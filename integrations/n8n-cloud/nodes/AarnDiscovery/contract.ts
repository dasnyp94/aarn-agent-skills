// Unsigned discovery only. No signing authority, external runtime packages or OS access.
export const ORIGIN = 'https://api.aarn.space';
export const ASSET = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913';
export const ROUTES = {
	web_read_v1: '/v1/web/read',
	web_content_extraction_v1: '/v1/web-content/extract',
	web_search_v1: '/v1/web/search',
	web_extract_json_v1: '/v1/web/extract-json',
	web_research_v1: '/v1/web/research',
} as const;
export type Offering = keyof typeof ROUTES;
type Obj = Record<string, unknown>;
export const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const fail = (): never => { throw new Error('Invalid AARN contract'); };
const bounded = (v: unknown, min: number, max: number): v is string =>
	typeof v === 'string' && v.trim().length >= min && v.length <= max;
const integer = (v: unknown, min: number, max: number): boolean =>
	typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;
const only = (v: Obj, fields: string[]) => Object.keys(v).every((k) => fields.includes(k));
export function offering(v: unknown): Offering {
	if (typeof v !== 'string' || !Object.hasOwn(ROUTES, v)) return fail();
	return v as Offering;
}
const canonicalId = (id: Offering) => id.replace(/_v1$/, ':v1');
const publicUrl = (v: unknown): boolean => {
	if (!bounded(v, 8, 2048)) return false;
	try { const u = new URL(v); return ['https:', 'http:'].includes(u.protocol) && !u.username && !u.password; }
	catch { return false; }
};
const fields: Record<Offering, string[]> = {
	web_read_v1: ['url', 'output_format', 'include_metadata', 'include_links'],
	web_content_extraction_v1: ['urls', 'output_format', 'include_metadata', 'include_links'],
	web_search_v1: ['query', 'max_results', 'language', 'time_range'],
	web_extract_json_v1: ['url', 'schema'],
	web_research_v1: ['query', 'instructions', 'max_sources'],
};
export function requestBody(id: Offering, raw: unknown): Obj {
	const v: unknown = typeof raw === 'string' ? JSON.parse(raw) : raw;
	if (!isObject(v) || !only(v, fields[id]) || Buffer.byteLength(JSON.stringify(v)) > 8192) return fail();
	const input = structuredClone(v);
	if (id === 'web_read_v1' || id === 'web_extract_json_v1') {
		if (!publicUrl(input.url)) return fail();
	}
	if (id === 'web_content_extraction_v1' &&
		(!Array.isArray(input.urls) || !integer(input.urls.length, 1, 5) || !input.urls.every(publicUrl))) return fail();
	if (id === 'web_read_v1' || id === 'web_content_extraction_v1') {
		if (input.output_format !== undefined && input.output_format !== 'markdown' && input.output_format !== 'text') return fail();
		for (const k of ['include_metadata', 'include_links']) {
			if (input[k] !== undefined && typeof input[k] !== 'boolean') return fail();
		}
	}
	if (id === 'web_search_v1' || id === 'web_research_v1') {
		if (!bounded(input.query, 2, 500)) return fail();
		input.query = input.query.trim();
		if (id === 'web_search_v1') {
			if (input.max_results !== undefined && !integer(input.max_results, 1, 5)) return fail();
			if (input.language !== undefined && !bounded(input.language, 1, 16)) return fail();
			if (input.time_range !== undefined && (typeof input.time_range !== 'string' || !['day', 'month', 'year'].includes(input.time_range))) return fail();
		} else if (!bounded(input.instructions, 1, 2000) ||
			(input.max_sources !== undefined && !integer(input.max_sources, 1, 5))) return fail();
	}
	if (id === 'web_extract_json_v1') {
		const s = input.schema;
		if (!isObject(s) || s.type !== 'object' || s.additionalProperties !== false ||
			!isObject(s.properties) || !Array.isArray(s.required) ||
			!only(s, ['type', 'additionalProperties', 'properties', 'required'])) return fail();
		const keys = Object.keys(s.properties);
		const required = s.required;
		if (!integer(keys.length, 1, 6) || required.length !== keys.length ||
			new Set(required).size !== keys.length || keys.some(k => !required.includes(k))) return fail();
		for (const k of keys) {
			const p = s.properties[k];
			if (!bounded(k, 1, 80) || ['__proto__', 'prototype', 'constructor'].includes(k) ||
				!isObject(p) || !only(p, ['type', 'description']) || !Array.isArray(p.type) ||
				p.type.length !== 2 || !p.type.includes('null') ||
				!p.type.some(x => ['string', 'number', 'integer', 'boolean'].includes(x)) ||
				(p.description !== undefined && !bounded(p.description, 1, 500))) return fail();
		}
	}
	return input;
}
function atomic(v: unknown): bigint {
	if (typeof v !== 'string' || !/^(?:0|[1-9]\d{0,8})(?:\.\d{1,6})?$/.test(v)) return fail();
	const [whole, fraction = ''] = v.split('.');
	return BigInt(whole) * 1000000n + BigInt(fraction.padEnd(6, '0'));
}
export type Row = { offering_id: string; url: string; indicative_price_usdc: string; method: 'POST' };
export function catalog(guide: unknown): Row[] {
	if (!isObject(guide) || guide.schema !== 'aarn-buyer-integration/v1' ||
		!isObject(guide.protocol) || guide.protocol.network !== 'eip155:8453' ||
		guide.protocol.version !== 2 || guide.buyer_funded_only !== true ||
		!Array.isArray(guide.offerings) || guide.offerings.length > 100) return fail();
	const rows: Row[] = [];
	for (const id of Object.keys(ROUTES) as Offering[]) {
		const matches = guide.offerings.filter(r => isObject(r) && r.offering_id === canonicalId(id));
		if (matches.length > 1) return fail();
		if (matches.length === 0) continue;
		const r = matches[0] as Obj;
		if (r.availability !== 'LIVE') continue;
		const url = ORIGIN + ROUTES[id];
		if (r.url !== url || r.method !== 'POST' || typeof r.indicative_price_usdc !== 'string' ||
			atomic(r.indicative_price_usdc) <= 0n) return fail();
		rows.push({ offering_id: canonicalId(id), url, indicative_price_usdc: r.indicative_price_usdc, method: 'POST' });
	}
	return rows;
}
export function selectRow(rows: Row[], id: Offering): Row {
	const r = rows.find(row => row.offering_id === canonicalId(id));
	if (!r) return fail();
	return r;
}
export function inspectChallenge(encoded: unknown, row: Row): Obj {
	if (typeof encoded !== 'string' || encoded.length > 65536 ||
		!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(encoded)) return fail();
	const c: unknown = JSON.parse(Buffer.from(encoded, 'base64').toString('utf8'));
	if (!isObject(c) || c.x402Version !== 2 || !isObject(c.resource) ||
		c.resource.url !== row.url || !Array.isArray(c.accepts) || c.accepts.length !== 1) return fail();
	const a: unknown = c.accepts[0];
	if (!isObject(a) || a.scheme !== 'exact' || a.network !== 'eip155:8453' ||
		typeof a.asset !== 'string' || a.asset.toLowerCase() !== ASSET ||
		typeof a.amount !== 'string' || !/^[1-9]\d{0,14}$/.test(a.amount) ||
		BigInt(a.amount) > atomic(row.indicative_price_usdc) ||
		typeof a.payTo !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(a.payTo) || /^0x0{40}$/i.test(a.payTo)) return fail();
	return {
		mode: 'PREVIEW_UNPAID', offering_id: row.offering_id, resource: row.url,
		network: a.network, asset: ASSET, amount_atomic: a.amount, payee: a.payTo.toLowerCase(),
		delivery: false, settlement: false, payment_authorized: false,
	};
}
