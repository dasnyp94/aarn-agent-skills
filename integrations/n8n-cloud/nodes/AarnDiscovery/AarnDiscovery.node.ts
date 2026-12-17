import { NodeConnectionTypes } from 'n8n-workflow';
import type { IDataObject, IExecuteFunctions, INodeExecutionData, INodeType, INodeTypeDescription, IHttpRequestOptions } from 'n8n-workflow';
import { ORIGIN, catalog, inspectChallenge, isObject, offering, requestBody, selectRow } from './contract';

const hold = () => ({ mode: 'HOLD_UNPAID', delivery: false, settlement: false, payment_authorized: false });
export async function executeDiscovery(ctx: IExecuteFunctions): Promise<INodeExecutionData[][]> {
	const output = (json: IDataObject): INodeExecutionData[][] => [[{json, pairedItem: {item: 0}}]];
	try {
		if (ctx.getInputData().length !== 1 || ctx.getNode().retryOnFail) return output(hold());
		const operation = ctx.getNodeParameter('operation', 0);
		if (operation !== 'catalog' && operation !== 'quote') return output(hold());
		const id = operation === 'quote' ? offering(ctx.getNodeParameter('offeringId', 0)) : undefined;
		const input = id ? requestBody(id, ctx.getNodeParameter('requestJson', 0)) : undefined;
		const signal = ctx.getExecutionCancelSignal();
		signal?.throwIfAborted();
		const options: Omit<IHttpRequestOptions, 'url'> = {
			returnFullResponse: true, ignoreHttpStatusErrors: true, disableFollowRedirect: true,
			timeout: 20000, maxResponseBodyBytes: 262144, abortSignal: signal, json: true,
			headers: { accept: 'application/json' },
		};
		const guide: unknown = await ctx.helpers.httpRequest({...options, url: ORIGIN + '/.well-known/aarn-buyer.json', method: 'GET'});
		signal?.throwIfAborted();
		if (!isObject(guide) || guide.statusCode !== 200) return output(hold());
		const rows = catalog(guide.body);
		if (!id) return output({mode: 'CATALOG_UNPAID', offerings: rows, delivery: false, settlement: false, payment_authorized: false});
		const row = selectRow(rows, id);
		const quote: unknown = await ctx.helpers.httpRequest({...options, url: row.url, method: 'POST',
			headers: {accept: 'application/json', 'content-type': 'application/json'}, body: input as IDataObject});
		signal?.throwIfAborted();
		if (!isObject(quote) || quote.statusCode !== 402 || !isObject(quote.headers)) return output(hold());
		const keys = Object.keys(quote.headers).filter(k => k.toLowerCase() === 'payment-required');
		if (keys.length !== 1) return output(hold());
		return output(inspectChallenge(quote.headers[keys[0]], row) as IDataObject);
	} catch {
		return output(hold());
	}
}
export class AarnDiscovery implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'AARN Discovery',
		name: 'aarnDiscovery',
		icon: { light: 'file:aarnDiscovery.svg', dark: 'file:aarnDiscovery.dark.svg' },
		subtitle: '={{$parameter["operation"]}}',
		group: ['transform'],
		version: 1,
		description: 'Discover AARN web services and inspect unpaid x402 quotes',
		defaults: { name: 'AARN Discovery' },
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		usableAsTool: true,
		properties: [
			{
				displayName: 'Operation', name: 'operation', type: 'options', noDataExpression: true,
				options: [
					{ name: 'Get Catalog', value: 'catalog', action: 'Get catalog' },
					{ name: 'Get Unpaid Quote', value: 'quote', action: 'Get unpaid quote' },
				],
				default: 'catalog',
			},
			{
				displayName: 'Offering', name: 'offeringId', type: 'options',
				displayOptions: { show: { operation: ['quote'] } },
				options: [
					{ name: 'Web Content Extraction', value: 'web_content_extraction_v1' },
					{ name: 'Web Extract JSON', value: 'web_extract_json_v1' },
					{ name: 'Web Read', value: 'web_read_v1' },
					{ name: 'Web Research', value: 'web_research_v1' },
					{ name: 'Web Search', value: 'web_search_v1' },
				],
				default: 'web_search_v1',
			},
			{
				displayName: 'Request Body', name: 'requestJson', type: 'json',
				displayOptions: { show: { operation: ['quote'] } },
				default: '{"query":"example","max_results":3}',
				required: true,
				description: 'Canonical request body for the selected offering. Never include credentials or payment data.',
			},
		],
	};
	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> { return executeDiscovery(this); }
}
