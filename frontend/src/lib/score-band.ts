export type ScoreBand = 'good' | 'soso' | 'poor';

export function clampScore(value: number): number {
    if (!Number.isFinite(value)) return 0;
    const clamped = Math.round(Math.min(100, Math.max(0, value)));
    return clamped === 0 ? 0 : clamped;
}

export function getScoreBand(value: number): ScoreBand {
    const score = clampScore(value);
    if (score >= 90) return 'good';
    if (score >= 50) return 'soso';
    return 'poor';
}

export function getScoreBandLabel(band: ScoreBand): string {
    switch (band) {
        case 'good':
            return 'Good';
        case 'soso':
            return 'Needs work';
        case 'poor':
            return 'Poor';
    }
}

export function formatScoreValueText(value: number): string {
    const score = clampScore(value);
    const label = getScoreBandLabel(getScoreBand(score));
    return `${score} out of 100, ${label}`;
}
