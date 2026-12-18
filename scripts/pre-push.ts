#!/usr/bin/env bun

/**
 * Pre-push validation script.
 * Delegates to the shared Bun verification runner (scripts/verify-all.ts)
 * and manifest (scripts/verify-manifest.ts) so local checks match CI.
 */

import { runVerification } from './verify-all.ts';

const ok = runVerification({
    title: 'Pre-Push Validation',
    includeAudit: true,
});

process.exit(ok ? 0 : 1);
