// oxlint-disable-next-line import/no-unassigned-import
import 'dotenv/config';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { timeout } from 'hono/timeout';
import { methodNotAllowed } from 'hono/method-not-allowed';
import { securityHeaders, rateLimitMiddleware } from './middleware/security';
import waitlistRouter from './routes/waitlist';
import adminRouter from './routes/admin';
import paymentsRouter from './routes/payments';
import scrapeRouter from './routes/scrape';
import submitRouter from './routes/submit';
import slotsRouter from './routes/slots';
import sponsorRouter from './routes/sponsor';
import claimRouter from './routes/claim';
import newsletterRouter from './routes/newsletter';
import screenerRouter from './routes/screener';
import catalogRouter from './routes/catalog';
import votesRouter from './routes/votes';
import commentsRouter from './routes/comments';
import sitesRouter from './routes/sites';
import adminSitesRouter from './routes/admin-sites';
import adminReviewsRouter from './routes/admin-reviews';
import adminCommentsRouter from './routes/admin-comments';
import adminClaimsRouter from './routes/admin-claims';
import viewsRouter from './routes/views';
import statsRouter from './routes/stats';
import reviewsRouter from './routes/reviews';
import watchesRouter from './routes/watches';
import { mailRouter, internalMailRouter } from './routes/mail';
import { validateEnv } from './utils/env';
import { connectMongo, closeMongo, checkMongoHealth } from './utils/mongo';
import { connectRedis, disconnectRedis, checkRedisHealth } from './utils/redis';
import { logger, apiLogger, createRequestTimer } from './utils/logger';

const env = validateEnv();

export const app = new Hono();

// Request logging middleware with timing
app.use('*', async (c, next) => {
    const timer = createRequestTimer();
    const method = c.req.method;
    const path = c.req.path;

    apiLogger.debug('Request received', { method, path });

    await next();

    const duration = timer.getDuration();
    const status = c.res.status;

    // Use different log levels based on status code
    if (status >= 500) {
        apiLogger.error('Request completed', { method, path, status, duration: `${duration}ms` });
    } else if (status >= 400) {
        apiLogger.warn('Request completed', { method, path, status, duration: `${duration}ms` });
    } else {
        apiLogger.info('Request completed', { method, path, status, duration: `${duration}ms` });
    }
});

// Timeout for all requests (30 seconds)
app.use('*', timeout(30000));

// Security headers for all routes
app.use('*', securityHeaders);

// CORS for API routes - allow both www and non-www domains, plus admin
const corsOrigins = process.env.CORS_ORIGIN?.split(',').map((o) => o.trim()) ?? [
    'https://whyknot.live',
    'https://www.whyknot.live',
];
// Add localhost only in development environment
if (process.env.NODE_ENV === 'development') {
    corsOrigins.push(
        'http://localhost:4321',
        'http://127.0.0.1:4321',
        'http://localhost:4322',
        'http://127.0.0.1:4322',
    );
}
// Log CORS origins at startup for debugging
logger.info('CORS origins configured', { origins: corsOrigins });

app.use(
    '/api/*',
    cors({
        origin: corsOrigins,
        credentials: true,
        allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'OPTIONS'],
        // X-Watch-Key is the device key a site watch travels in (routes/watches.ts). It is a
        // preference holder, not a credential, and it never rides in a cookie or a URL.
        allowHeaders: ['Content-Type', 'Authorization', 'X-Watch-Key'],
        exposeHeaders: ['X-RateLimit-Limit', 'X-RateLimit-Remaining', 'X-RateLimit-Reset'],
        maxAge: 86400,
    }),
);

app.use(
    '/api/*',
    methodNotAllowed({
        app,
        onMethodNotAllowed: (c, methods) =>
            c.json({ error: 'method_not_allowed' }, 405, {
                Allow: methods.join(', '),
            }),
    }),
);

// Global rate limiting for API routes
app.use('/api/*', rateLimitMiddleware());

app.route('/api', waitlistRouter);
app.route('/api', adminRouter);
app.route('/api', paymentsRouter);
app.route('/api', scrapeRouter);
app.route('/api', submitRouter);
app.route('/api', slotsRouter);
app.route('/api', sponsorRouter);
app.route('/api', claimRouter);
app.route('/api', newsletterRouter);
app.route('/api', screenerRouter);
app.route('/api', catalogRouter);
app.route('/api', votesRouter);
app.route('/api', commentsRouter);
app.route('/api', sitesRouter);
app.route('/api', adminSitesRouter);
app.route('/api', adminReviewsRouter);
app.route('/api', adminCommentsRouter);
app.route('/api', adminClaimsRouter);
app.route('/api', viewsRouter);
app.route('/api', statsRouter);
app.route('/api', reviewsRouter);
app.route('/api', watchesRouter);
app.route('/api', mailRouter);

// The Cloudflare Email Worker relays to /internal/mail, not under /api: it is a machine
// endpoint with its own constant-time secret, and it must not inherit the browser CORS shape.
app.route('/', internalMailRouter);

// robots.txt - block all search engine indexing of API
app.get('/robots.txt', (c) => {
    return c.text(
        `User-agent: *
Disallow: /

# This is an API server, not a website.
# No pages should be indexed.`,
        200,
        {
            'Content-Type': 'text/plain; charset=utf-8',
            'Cache-Control': 'public, max-age=86400',
        },
    );
});

// Root health check
app.get('/', (c) =>
    c.json({
        ok: true,
        service: 'whyknot-backend',
        version: '0.1.0',
        timestamp: new Date().toISOString(),
    }),
);

// Detailed health check endpoint for Render
app.get('/health', async (c) => {
    try {
        const isRedisEnabled = env.USE_REDIS_RATE_LIMIT === '1' && Boolean(env.REDIS_URL);
        const mongoHealthy = await checkMongoHealth();
        const redisHealthy = isRedisEnabled ? await checkRedisHealth() : true;

        const checks = {
            mongodb: mongoHealthy,
            redis: isRedisEnabled ? (redisHealthy ? 'healthy' : 'unhealthy') : 'disabled (in-memory rate limiting)',
            timestamp: new Date().toISOString(),
        };

        const allHealthy = mongoHealthy && redisHealthy;

        return c.json(
            {
                ok: allHealthy,
                status: allHealthy ? 'healthy' : 'degraded',
                checks,
            },
            allHealthy ? 200 : 503,
        );
    } catch (error) {
        return c.json(
            {
                ok: false,
                status: 'unhealthy',
                error: error instanceof Error ? error.message : 'Unknown error',
            },
            503,
        );
    }
});

// Startup function with retry logic
async function startup() {
    const maxRetries = 3;
    let retries = 0;

    while (retries < maxRetries) {
        try {
            // Connect to MongoDB
            logger.info(`Attempting MongoDB connection`, { attempt: retries + 1, maxRetries });
            await connectMongo(env.MONGODB_URI, env.MONGODB_DB);
            logger.info('MongoDB connected successfully');

            // Connect to Redis if configured
            if (env.REDIS_URL) {
                await connectRedis(env.REDIS_URL);
                logger.info('Redis connected');
            } else {
                logger.warn('Redis not configured - using in-memory rate limiting');
            }

            return; // Success
        } catch (error) {
            retries++;
            logger.error(`Failed to connect to services`, {
                attempt: retries,
                maxRetries,
                error: error instanceof Error ? error.message : 'Unknown error',
            });

            if (retries >= maxRetries) {
                logger.error('Max retries reached. Exiting...');
                process.exit(1);
            }

            // Wait before retrying (exponential backoff)
            const waitTime = Math.min(1000 * Math.pow(2, retries - 1), 5000);
            logger.info(`Retrying in ${waitTime}ms...`);
            await new Promise((resolve) => setTimeout(resolve, waitTime));
        }
    }
}

const port = Number(process.env.PORT ?? 10000);
const host = '0.0.0.0'; // Required for Render

// Graceful shutdown
async function shutdown(signal: string) {
    logger.info(`${signal} received, starting graceful shutdown...`);

    try {
        await disconnectRedis();
        await closeMongo();
        logger.info('All connections closed');
        process.exit(0);
    } catch (error) {
        logger.error('Error during shutdown', {
            error: error instanceof Error ? error.message : 'Unknown error',
        });
        process.exit(1);
    }
}

if (import.meta.main) {
    process.on('SIGTERM', () => {
        void shutdown('SIGTERM');
    });
    process.on('SIGINT', () => {
        void shutdown('SIGINT');
    });

    // Imports expose the app for request tests without starting database connections.
    startup()
        .then(() => {
            if (process.env.NODE_ENV !== 'test') {
                logger.info('Server started', {
                    host,
                    port,
                    environment: process.env.NODE_ENV || 'development',
                    healthCheck: `http://${host}:${port}/health`,
                });
            }
            return undefined;
        })
        .catch((error) => {
            logger.error('Failed to start server', {
                error: error instanceof Error ? error.message : 'Unknown error',
            });
            process.exit(1);
        });
}

// Export for Bun server
export default {
    port,
    hostname: host,
    fetch: app.fetch,
};
