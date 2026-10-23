// `req.url` carries the dev server's bound hostname (always "localhost"), not the host the browser used
export function requestOrigin(req: Request): string {
	const url = new URL(req.url);
	const host = (req.headers.get('x-forwarded-host') ?? req.headers.get('host'))
		?.split(',')[0]
		.trim();
	if (!host) return url.origin;

	const protocol =
		req.headers.get('x-forwarded-proto')?.split(',')[0].trim() ??
		url.protocol.replace(/:$/, '');
	return `${protocol}://${host}`;
}
