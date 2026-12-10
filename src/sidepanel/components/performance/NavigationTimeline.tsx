import { t } from '@shared/uiLanguage';
import type { NavigationPhaseBreakdown } from '@shared/types/performance';
import { formatDurationMs } from '@shared/utils/performanceUtils';

interface NavigationTimelineProps {
  navigation: NavigationPhaseBreakdown | null;
}

interface PhaseItem {
  id: string;
  label: string;
  ms: number;
  color: string;
}

function formatNavType(type: string): string {
  switch (type) {
    case 'reload':
      return 'Reload';
    case 'back_forward':
      return 'Back/Forward';
    case 'prerender':
      return 'Prerender';
    case 'navigate':
    default:
      return 'Navigate';
  }
}

export function NavigationTimeline({ navigation }: NavigationTimelineProps) {
  if (!navigation) return null;

  const phases: PhaseItem[] = [
    { id: 'redirect', label: 'Redirect', ms: navigation.redirect, color: '#94a3b8' },
    { id: 'dns', label: 'DNS', ms: navigation.dns, color: '#38bdf8' },
    { id: 'tcp', label: 'TCP', ms: navigation.tcp, color: '#818cf8' },
    { id: 'tls', label: 'TLS', ms: navigation.tls, color: '#c084fc' },
    { id: 'wait', label: t('TTFB 대기', 'Waiting (TTFB)'), ms: navigation.requestWait, color: '#34d399' },
    {
      id: 'download',
      label: t('응답 수신', 'Response download'),
      ms: navigation.responseDownload,
      color: '#2dd4bf',
    },
    {
      id: 'dom',
      label: t('DOM 처리', 'DOM processing'),
      ms: navigation.domProcessing,
      color: '#fbbf24',
    },
    { id: 'load', label: t('Load 이벤트', 'Load event'), ms: navigation.loadEvent, color: '#f87171' },
  ];

  const sumPhases = phases.reduce((acc, p) => acc + p.ms, 0);
  const denom = Math.max(1, sumPhases);
  const nonZeroPhases = phases.filter((p) => p.ms >= 0.5);

  return (
    <section className="perf-section" aria-label={t('Navigation Timing 구간 분석', 'Navigation timing breakdown')}>
      <div className="perf-section-head">
        <h3>{t('Navigation Timing 구간 분석', 'Navigation timing breakdown')}</h3>
        <div className="perf-nav-badges">
          <span className="perf-meta-chip">
            {formatNavType(navigation.navigationType)}
          </span>
          {navigation.protocol && (
            <span className="perf-meta-chip">{navigation.protocol}</span>
          )}
        </div>
      </div>

      <div className="perf-timeline-card">
        <div className="perf-waterfall-bar" role="img" aria-label={t('탐색 단계별 소요 시간', 'Time spent in each navigation phase')}>
          {nonZeroPhases.length === 0 ? (
            <div className="perf-waterfall-empty" />
          ) : (
            nonZeroPhases.map((phase) => {
              const pct = Math.max(2, (phase.ms / denom) * 100);
              return (
                <div
                  key={phase.id}
                  className="perf-waterfall-seg"
                  style={{
                    width: `${pct}%`,
                    backgroundColor: phase.color,
                  }}
                  title={`${phase.label}: ${formatDurationMs(phase.ms)}`}
                />
              );
            })
          )}
        </div>

        <div className="perf-phase-legend">
          {phases
            .filter(
              (p) =>
                p.ms >= 0.5 ||
                p.id === 'wait' ||
                p.id === 'dom' ||
                p.id === 'load',
            )
            .map((phase) => (
              <div key={phase.id} className="perf-phase-item">
                <span
                  className="perf-phase-dot"
                  style={{ backgroundColor: phase.color }}
                />
                <span className="perf-phase-label">{phase.label}</span>
                <span className="perf-phase-val">
                  {formatDurationMs(phase.ms)}
                </span>
              </div>
            ))}
        </div>
      </div>
    </section>
  );
}
