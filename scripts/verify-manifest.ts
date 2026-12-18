export const PINNED_BUN_VERSION = '1.4.4';
export const DEVELOPMENT_BRANCH = 'dj/features';

export interface VerifyStep {
    id: 'format' | 'typecheck' | 'lint' | 'test' | 'build';
    label: string;
    script: string;
    command: string;
}

export interface PackageVerifySpec {
    name: 'backend' | 'frontend' | 'admin' | 'mail-worker';
    dir: string;
    label: string;
    install: boolean;
    audit: boolean;
    steps: readonly VerifyStep[];
}

export const VERIFY_PACKAGES: readonly PackageVerifySpec[] = [
    {
        name: 'backend',
        dir: 'backend',
        label: 'Backend',
        install: true,
        audit: true,
        steps: [
            { id: 'format', label: 'Format check', script: 'format:check', command: 'bun run format:check' },
            { id: 'typecheck', label: 'TypeScript check', script: 'typecheck', command: 'bun run typecheck' },
            { id: 'lint', label: 'Lint', script: 'lint', command: 'bun run lint' },
            { id: 'test', label: 'Tests', script: 'test', command: 'bun run test' },
            { id: 'build', label: 'Build', script: 'build', command: 'bun run build' },
        ],
    },
    {
        name: 'frontend',
        dir: 'frontend',
        label: 'Frontend',
        install: true,
        audit: true,
        steps: [
            { id: 'format', label: 'Format check', script: 'format:check', command: 'bun run format:check' },
            { id: 'typecheck', label: 'TypeScript check', script: 'typecheck', command: 'bun run typecheck' },
            { id: 'lint', label: 'Lint', script: 'lint', command: 'bun run lint' },
            { id: 'test', label: 'Tests', script: 'test', command: 'bun run test' },
            { id: 'build', label: 'Build', script: 'build', command: 'bun run build' },
        ],
    },
    {
        name: 'admin',
        dir: 'admin',
        label: 'Admin',
        install: true,
        audit: true,
        steps: [
            { id: 'format', label: 'Format check', script: 'format:check', command: 'bun run format:check' },
            { id: 'typecheck', label: 'TypeScript check', script: 'typecheck', command: 'bun run typecheck' },
            { id: 'lint', label: 'Lint', script: 'lint', command: 'bun run lint' },
            { id: 'test', label: 'Tests', script: 'test', command: 'bun run test' },
            { id: 'build', label: 'Build', script: 'build', command: 'bun run build' },
        ],
    },
    {
        name: 'mail-worker',
        dir: 'mail-worker',
        label: 'Mail Worker',
        install: false,
        audit: false,
        steps: [
            { id: 'lint', label: 'Syntax & Lint', script: 'lint', command: 'bun run lint' },
            { id: 'test', label: 'Tests', script: 'test', command: 'bun run test' },
        ],
    },
] as const;
