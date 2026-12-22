/** The websites whose pages may call this API with credentials. CORS and admin writes share it. */
export function allowedOrigins(): string[] {
    // An empty entry would match a request that sends no Origin at all.
    const origins = process.env.CORS_ORIGIN?.split(',').map((origin) => origin.trim()).filter(Boolean)
        ?? ['https://whyknot.live', 'https://www.whyknot.live']
    // Localhost only in development.
    if (process.env.NODE_ENV === 'development') {
        origins.push('http://localhost:4321', 'http://127.0.0.1:4321', 'http://localhost:4322', 'http://127.0.0.1:4322')
    }
    return origins
}
