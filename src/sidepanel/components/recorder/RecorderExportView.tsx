import { useEffect, useMemo, useState } from 'react';
import type { ExportFramework } from '@shared/types/recorder';

type ExportPreviewTab = ExportFramework | 'json';

interface RecorderExportViewProps {
  actionCount: number;
  exportFramework: ExportFramework;
  onChangeFramework: (framework: ExportFramework) => void;
  generatedCode: string;
  generatedJson: string;
  maskPasswords: boolean;
  hasPasswordActions: boolean;
  copiedTarget: string | null;
  onCopy: (mode: ExportPreviewTab) => void;
  onDownloadSpec: (framework: ExportFramework) => void;
  onDownloadJson: () => void;
  onAiEnhanceE2e?: () => void;
  onAiBugReport?: () => void;
}

export function RecorderExportView({
  actionCount,
  exportFramework,
  onChangeFramework,
  generatedCode,
  generatedJson,
  maskPasswords,
  hasPasswordActions,
  copiedTarget,
  onCopy,
  onDownloadSpec,
  onDownloadJson,
  onAiEnhanceE2e,
  onAiBugReport,
}: RecorderExportViewProps) {
  const [previewMode, setPreviewMode] =
    useState<ExportPreviewTab>(exportFramework);

  useEffect(() => {
    setPreviewMode((prev) => (prev === 'json' ? 'json' : exportFramework));
  }, [exportFramework]);

  const activeContent =
    previewMode === 'json' ? generatedJson : generatedCode;

  const lines = useMemo(() => activeContent.split('\n'), [activeContent]);

  const handleSelectMode = (mode: ExportPreviewTab) => {
    setPreviewMode(mode);
    if (mode === 'playwright' || mode === 'puppeteer') {
      onChangeFramework(mode);
    }
  };

  if (actionCount === 0) {
    return (
      <div className="net-empty-state">
        <div className="net-empty-title">내보낼 액션이 없습니다</div>
        <p className="net-empty-desc">
          녹화 시작 버튼을 눌러 웹페이지에서 클릭·입력·이동·스크롤 액션을 기록한
          뒤 <strong>JSON</strong> 또는 <strong>Playwright / Puppeteer</strong>{' '}
          테스트 코드로 내보내세요.
        </p>
      </div>
    );
  }

  const isCopied = copiedTarget === previewMode;

  return (
    <div className="rec-export-view">
      {/* Format Segmented Control + Action Buttons */}
      <div className="rec-export-head">
        <div
          className="rec-format-group"
          role="group"
          aria-label="Export output format"
        >
          <button
            type="button"
            className={`rec-format-btn ${previewMode === 'playwright' ? 'active' : ''}`}
            onClick={() => handleSelectMode('playwright')}
          >
            Playwright
          </button>
          <button
            type="button"
            className={`rec-format-btn ${previewMode === 'puppeteer' ? 'active' : ''}`}
            onClick={() => handleSelectMode('puppeteer')}
          >
            Puppeteer
          </button>
          <button
            type="button"
            className={`rec-format-btn ${previewMode === 'json' ? 'active' : ''}`}
            onClick={() => handleSelectMode('json')}
          >
            JSON
          </button>
        </div>

        <div className="rec-export-actions">
          {onAiEnhanceE2e && previewMode !== 'json' && (
            <button
              type="button"
              className="ai-trigger-btn"
              onClick={onAiEnhanceE2e}
              title="AI로 셀렉터를 안정화하고 expect() 검증 구문을 추가한 실무형 테스트 코드로 고도화합니다"
            >
              <span aria-hidden="true">✦</span>
              <span>E2E 고도화</span>
            </button>
          )}
          {onAiBugReport && (
            <button
              type="button"
              className="ai-trigger-btn"
              onClick={onAiBugReport}
              title="녹화된 액션과 같은 탭의 네트워크 오류 로그를 종합해 QA 버그 리포트를 자동 생성합니다"
            >
              <span aria-hidden="true">✦</span>
              <span>버그 리포트</span>
            </button>
          )}
          <button
            type="button"
            className={`net-tool-btn ${isCopied ? 'rec-btn-copied' : ''}`}
            onClick={() => onCopy(previewMode)}
            title="현재 출력 코드를 클립보드에 복사합니다"
          >
            {isCopied ? '✓ 복사됨' : '코드 복사'}
          </button>

          {previewMode === 'json' ? (
            <button
              type="button"
              className="cap-download-btn"
              onClick={onDownloadJson}
              title="기록된 액션을 JSON 파일로 다운로드합니다"
            >
              ⬇ .json
            </button>
          ) : (
            <button
              type="button"
              className="cap-download-btn"
              onClick={() => onDownloadSpec(previewMode)}
              title="재현 가능한 테스트 스크립트(.spec.js)를 다운로드합니다"
            >
              ⬇ .spec.js
            </button>
          )}
        </div>
      </div>

      {/* Contextual Hint */}
      <div className="rec-export-meta-bar">
        <span className="rec-export-meta-text">
          {previewMode === 'playwright'
            ? '@playwright/test (.spec.js) · 자동 대기 & Locator 기반'
            : previewMode === 'puppeteer'
              ? 'puppeteer (.spec.js) · waitForSelector 기반 독립 실행'
              : 'devlens-action-recording/v1 · 구조화된 타임라인 JSON'}
        </span>
        {hasPasswordActions && (
          <span
            className={`rec-security-pill ${maskPasswords ? 'is-safe' : 'is-raw'}`}
            title={
              maskPasswords
                ? '비밀번호 입력 값이 마스킹되어 내보내집니다'
                : '비밀번호 마스킹이 꺼져 있습니다'
            }
          >
            {maskPasswords ? '🔒 PW 마스킹됨' : '⚠ PW 원본'}
          </span>
        )}
      </div>

      {/* Line-numbered Code Preview */}
      <div className="rec-code-viewport" role="region" aria-label="Generated export code">
        <pre className="rec-code-pre">
          {lines.map((line, index) => (
            <div key={index} className="rec-code-line">
              <span className="rec-code-ln" aria-hidden="true">
                {index + 1}
              </span>
              <code
                className={`rec-code-text ${
                  line.trimStart().startsWith('//') ? 'is-comment' : ''
                }`}
              >
                {line || ' '}
              </code>
            </div>
          ))}
        </pre>
      </div>
    </div>
  );
}
