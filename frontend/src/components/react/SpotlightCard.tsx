import React, { useEffect, useRef } from 'react';
import { trackPointerGeometry } from '../../lib/pointer-geometry';

interface SpotlightCardProps {
    children: React.ReactNode;
    className?: string;
    spotlightColor?: string;
    spotlightSize?: number;
}

export const SpotlightCard: React.FC<SpotlightCardProps> = ({
    children,
    className = '',
    spotlightColor = 'rgba(32, 197, 181, 0.15)',
    spotlightSize = 350
}) => {
    const cardRef = useRef<HTMLDivElement>(null);
    const overlayRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        const card = cardRef.current;
        if (!card) return;

        return trackPointerGeometry(card, {
            onEnter() {
                if (overlayRef.current) {
                    overlayRef.current.style.opacity = '1';
                }
            },
            onFrame({ x, y }) {
                const overlay = overlayRef.current;
                if (!overlay) return;
                overlay.style.setProperty('--mx', `${x}px`);
                overlay.style.setProperty('--my', `${y}px`);
                overlay.style.opacity = '1';
            },
            onLeave() {
                if (overlayRef.current) {
                    overlayRef.current.style.opacity = '0';
                }
            },
        });
    }, []);

    return (
        <div
            ref={cardRef}
            className={`spotlight-card-root ${className}`}
            style={{
                position: 'relative',
                overflow: 'hidden'
            }}
        >
            <div
                ref={overlayRef}
                style={{
                    position: 'absolute',
                    inset: 0,
                    pointerEvents: 'none',
                    opacity: 0,
                    transition: 'opacity 0.3s ease',
                    background: `radial-gradient(${spotlightSize}px circle at var(--mx, 0px) var(--my, 0px), ${spotlightColor}, transparent 80%)`,
                    zIndex: 0
                }}
                aria-hidden="true"
            />
            <div style={{ position: 'relative', zIndex: 1 }}>
                {children}
            </div>
        </div>
    );
};

export default SpotlightCard;
