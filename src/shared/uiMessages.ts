/**
 * Localizes DevLens-owned notices at display time. Workers store these notices in
 * Korean, so a language change can immediately update existing recordings and panels.
 * Captured bodies, user input, and model output must be displayed directly.
 */
const messages: [string, string][] = [
  // AI providers
  [
    '{provider} API 키 인증에 실패했습니다 ({status}). 설정에서 API 키와 권한을 확인해 주세요. ({detail})',
    '{provider} API key authentication failed ({status}). Check the key and its permissions in AI settings. ({detail})',
  ],
  [
    '{provider} 모델을 찾을 수 없습니다 ({status}). AI 설정에서 \'모델 불러오기\'로 사용 가능한 모델 ID를 선택해 주세요. ({detail})',
    '{provider} model not found ({status}). Select an available model ID using Load models in AI settings. ({detail})',
  ],
  [
    '{provider} API 요청 한도 또는 잔여 크레딧을 초과했습니다 ({status}). 잠시 후 다시 시도하거나 요금제를 확인하세요. ({detail})',
    '{provider} API quota or credit limit reached ({status}). Try again later or check your plan. ({detail})',
  ],
  ['{provider} 서버 일시 오류 ({status}): {detail}', 'Temporary {provider} server error ({status}): {detail}'],
  ['{provider} API 오류 ({status}): {detail}', '{provider} API error ({status}): {detail}'],
  ['응답 스트림 본문이 비어 있습니다.', 'The response stream has no body.'],
  ['API 키를 입력해 주세요.', 'Enter an API key.'],
  [
    '{provider} 연결 성공 ({latency}ms · 모델 {count}개 조회됨)',
    'Connected to {provider} ({latency} ms). Models found: {count}.',
  ],
  ['연결 테스트 시간이 초과되었습니다 (15초).', 'The connection test timed out after 15 seconds.'],
  ['네트워크 연결 실패: {detail}', 'Network connection failed: {detail}'],
  [
    '{provider} API 키가 설정되지 않았습니다. 상단 \'✨ AI\' 설정에서 API 키를 입력해 주세요.',
    'No API key is configured for {provider}. Open ✨ AI in the header to enter your key.',
  ],
  ['AI 분석이 취소되었습니다.', 'AI analysis was canceled.'],
  ['Gemini 스트림 오류: {detail}', 'Gemini stream error: {detail}'],
  ['Gemini 스트림 오류', 'Gemini stream error'],
  ['OpenAI 스트림 오류: {detail}', 'OpenAI stream error: {detail}'],
  ['OpenAI 스트림 오류', 'OpenAI stream error'],
  ['Claude 스트림 오류: {detail}', 'Claude stream error: {detail}'],
  ['Claude 스트림 오류', 'Claude stream error'],

  // Windows and Network
  ['탭(#{tabId})을 찾을 수 없습니다.', 'Tab #{tabId} was not found.'],
  ['새 DevLens 창을 생성하지 못했습니다.', 'Could not create a DevLens window.'],
  ['새 창 열기 실패: {detail}', 'Could not open a new window: {detail|message}'],
  ['탭 #{tabId}을(를) 찾을 수 없습니다.', 'Tab #{tabId} was not found.'],
  ['제한된 페이지에서는 네트워크 캡처를 실행할 수 없습니다: {url}', 'Network capture is unavailable on this restricted page: {url}'],
  [
    '메모리 절약 모드로 일시 중단된 탭입니다. 페이지를 활성화하거나 새로고침한 뒤 다시 시도해 주세요.',
    'Memory Saver suspended this tab. Activate or reload it and try again.',
  ],
  ['CDP Network.enable 실패: {detail}', 'CDP Network.enable failed: {detail|message}'],
  ['요청이 아직 완료되지 않았습니다.', 'The request is still in progress.'],
  ['요청 실패 ({detail})로 응답 본문이 없습니다.', 'The request failed ({detail}) and has no response body.'],
  ['요청이 실패하여 응답 본문이 없습니다.', 'The request failed and has no response body.'],
  ['HTTP {status} 응답은 본문이 없습니다.', 'HTTP {status} responses have no body.'],
  [
    '디버거 캡처가 중지되어 응답 본문을 새로 가져올 수 없습니다. 캡처를 켠 상태에서 요청을 다시 확인해 주세요.',
    'Debugger capture has stopped. Start capture and repeat the request to retrieve the response body.',
  ],
  [
    '파일 크기가 너무 커서 미리보기를 생략했습니다 ({size} KB). 새 탭에서 직접 확인하세요.',
    'The file is too large to preview ({size} KB). Open it in a new tab to inspect it.',
  ],
  ['바이너리 파일 크기가 너무 커서 미리보기를 생략했습니다 ({size} KB).', 'The binary file is too large to preview ({size} KB).'],
  ['응답 본문이 비어 있습니다.', 'The response body is empty.'],
  ['바이너리 응답 크기가 너무 커서 미리보기를 생략했습니다 ({size} KB).', 'The binary response is too large to preview ({size} KB).'],
  ['응답 본문을 가져올 수 없습니다.', 'Could not retrieve the response body.'],
  [
    '브라우저 리소스 버퍼에서 본문이 해제되었거나(페이지 이동 등) 본문이 없는 응답입니다.',
    'The browser released the response body, possibly after navigation, or the response contained no body.',
  ],
  ['응답 본문 데이터가 비어 있습니다.', 'The response body contains no data.'],
  ['응답 본문 조회 실패: {detail}', 'Could not fetch the response body: {detail|message}'],

  // Performance
  ['페이지 로딩 완료를 기다리는 중...', 'Waiting for the page to finish loading...'],
  ['재측정 중 대상 탭이 닫혔습니다.', 'The target tab closed during measurement.'],
  ['탭 새로고침 실패: {detail}', 'Page reload failed: {detail|message}'],
  ['제한된 페이지에서는 성능 데이터를 수집할 수 없습니다: {url}', 'Performance data is unavailable on this restricted page: {url}'],
  [
    '메모리 절약 모드로 일시 중단된 탭입니다. 페이지를 활성화하거나 새로고침한 뒤 다시 시도하세요.',
    'Memory Saver suspended this tab. Activate or reload it and try again.',
  ],
  ['페이지 컨텍스트에서 성능 데이터를 받지 못했습니다.', 'The page did not return performance data.'],
  ['성능 지표 수집 실패: {detail}', 'Could not collect performance metrics: {detail|message}'],
  ['제한된 페이지에서는 새로고침 재측정을 실행할 수 없습니다: {url}', 'Reload and measure is unavailable on this restricted page: {url}'],
  ['캐시를 무시하고 페이지를 새로고침하는 중...', 'Reloading the page with the cache bypassed...'],
  ['페이지를 새로고침하는 중...', 'Reloading the page...'],
  [
    'Navigation · Paint(FCP/LCP) · Resource 지표를 수집하는 중...',
    'Collecting Navigation, Paint (FCP/LCP), and Resource metrics...',
  ],

  // Recorder
  ['탭 #{tabId}를 찾을 수 없습니다.', 'Tab #{tabId} was not found.'],
  ['보안 제한 페이지에서는 액션을 녹화할 수 없습니다: {url}', 'Action recording is unavailable on this restricted page: {url}'],
  [
    '메모리 절약 모드로 일시 중단된 탭입니다. 탭을 활성화하거나 새로고침한 뒤 다시 시도하세요.',
    'Memory Saver suspended this tab. Activate or reload it and try again.',
  ],
  ['페이지 녹화 스크립트 연결에 실패했습니다: {detail}', 'Could not connect to the page recorder: {detail|message}'],
  ['녹화가 시작되었습니다.', 'Recording started.'],
  ['녹화가 일시정지되었습니다.', 'Recording paused.'],
  ['대상 탭을 더 이상 녹화할 수 없어 녹화가 종료되었습니다.', 'Recording ended because the target tab can no longer be recorded.'],
  ['녹화 대상 탭이 닫혔거나 제한된 페이지로 이동했습니다.', 'The recording tab closed or navigated to a restricted page.'],
  [
    '녹화 재개 중 페이지 연결에 실패했습니다: {detail}',
    'Could not reconnect to the page while resuming recording: {detail|message}',
  ],
  ['녹화를 재개했습니다.', 'Recording resumed.'],
  ['녹화가 종료되었습니다. 총 {count}개 액션 기록됨.', 'Recording stopped. Actions recorded: {count}.'],
  ['기록된 액션을 초기화했습니다.', 'Recorded actions cleared.'],
  ['녹화를 정지하거나 일시정지한 뒤 검증을 추가하세요.', 'Stop or pause recording before adding an assertion.'],
  ['검증을 추가할 단계를 다시 선택하세요.', 'Select the step where you want to add the assertion.'],
  [
    '단계 수 한도에 도달했습니다. 기존 단계를 정리한 뒤 추가하세요.',
    'The step limit has been reached. Remove a step before adding another.',
  ],
  ['제한된 페이지로 이동하여 녹화가 자동 일시정지되었습니다.', 'Recording paused automatically after navigation to a restricted page.'],
  ['이동할 수 없는 URL입니다: {url}', 'Cannot navigate to this URL: {url}'],
  ['재생 대상 탭이 닫혔습니다.', 'The replay tab closed.'],
  ['재생이 중지되었습니다.', 'Replay stopped.'],
  ['녹화를 먼저 정지(Stop)한 뒤 재생할 수 있습니다.', 'Stop the recording before starting replay.'],
  ['재생할 녹화된 액션이 없습니다.', 'There are no recorded actions to replay.'],
  ['보안 제한 페이지에서는 액션을 재생할 수 없습니다: {url}', 'Replay is unavailable on this restricted page: {url}'],
  ['이 탭에서 이미 액션 재생이 진행 중입니다.', 'A replay is already running in this tab.'],
  ['총 {count}개 액션 재생을 시작합니다 ({speed}x)...', 'Starting replay at {speed}× (actions: {count})...'],
  ['사용자가 재생을 중지했습니다.', 'You stopped the replay.'],
  ['단계 {index} / {count} 실행 중 ({action})', 'Running step {index} of {count} ({action})'],
  ['대상 탭이 닫혔습니다.', 'The target tab closed.'],
  ['단계 {index} 검증에 실패해 재생을 멈췄습니다.', 'Replay stopped because the assertion failed at step {index}.'],
  [
    '재생 완료 (성공 {passed} · 경고 {warnings} · 실패 {failed})',
    'Replay complete (passed: {passed} · warnings: {warnings} · failed: {failed})',
  ],
  ['재생 완료 (성공 {passed} · 경고 {warnings})', 'Replay complete (passed: {passed} · warnings: {warnings})'],
  ['총 {count}개 액션 재생이 완료되었습니다.', 'Replay complete. Actions replayed: {count}.'],
  ['재생 중 오류 발생: {detail}', 'Replay error: {detail|message}'],
  ['검증할 단계, CSS 선택자와 기대 조건을 확인하세요.', 'Check the selected step, CSS selector, and expected condition.'],
  ['재생을 중지한 뒤 검증 단계를 추가하세요.', 'Stop replay before adding an assertion.'],

  // Screenshots
  ['Offscreen Canvas 문서와 연결할 수 없습니다.', 'Could not connect to the offscreen canvas document.'],
  [
    '캡처 도중 다른 탭으로 전환되어 캡처를 중단했습니다. 대상 탭을 유지한 상태에서 다시 시도하세요.',
    'Capture stopped because the active tab changed. Keep the target tab active and try again.',
  ],
  ['captureVisibleTab이 빈 이미지를 반환했습니다.', 'captureVisibleTab returned an empty image.'],
  ['화면 캡처 재시도 횟수를 초과했습니다.', 'Screen capture exceeded its retry limit.'],
  ['제한된 브라우저 페이지는 캡처할 수 없습니다: {url}', 'This restricted browser page cannot be captured: {url}'],
  [
    '현재 탭 또는 브라우저 창에서 이미 캡처 작업이 진행 중입니다. 완료되거나 취소한 뒤 다시 시도하세요.',
    'A capture is already running in this tab or browser window. Wait for it to finish or cancel it before trying again.',
  ],
  ['탭(#{tabId})을 활성화할 수 없습니다.', 'Could not activate tab #{tabId}.'],
  ['현재 보이는 영역을 캡처하는 중...', 'Capturing the visible area...'],
  ['고해상도 PNG 이미지를 생성하는 중...', 'Creating a high-resolution PNG...'],
  ['현재 화면 캡처가 완료되었습니다.', 'Visible area captured.'],
  ['페이지 레이아웃과 고정 요소를 분석하는 중...', 'Analyzing the page layout and fixed elements...'],
  ['사용자가 캡처를 취소했습니다.', 'You canceled the capture.'],
  ['스크롤 분할 캡처 시작 (예상 {count}개 영역)...', 'Starting full-page capture (estimated sections: {count})...'],
  ['영역 캡처 및 병합 중 ({index} / {count})', 'Capturing and stitching section {index} of {count}'],
  ['페이지 스크롤 및 고정 요소를 원래대로 복원하는 중...', 'Restoring the scroll position and fixed elements...'],
  ['고해상도 PNG 이미지를 최종 생성하는 중...', 'Creating the final high-resolution PNG...'],
  [
    '페이지가 매우 길어 안전 한계({height}px / 최대 {count}개 영역)까지만 캡처했습니다.',
    'This page exceeded the capture limit. Captured up to {height}px or {count} sections.',
  ],
  [
    '페이지가 매우 길어 안전 한계({height}px / 최대 {count}개 영역)까지만 캡처했습니다. 브라우저 Canvas 최대 높이 제한에 맞춰 해상도를 {percent}% 비율로 자동 조정해 병합했습니다.',
    'This page exceeded the capture limit. Captured up to {height}px or {count} sections. The image was scaled to {percent}% to fit the browser’s maximum canvas height.',
  ],
  [
    '브라우저 Canvas 최대 높이 제한에 맞춰 해상도를 {percent}% 비율로 자동 조정해 병합했습니다.',
    'The image was scaled to {percent}% to fit the browser’s maximum canvas height.',
  ],
  ['전체 화면 캡처 및 이미지 병합이 완료되었습니다.', 'Full-page capture and stitching complete.'],
  ['캡처가 취소되었으며 페이지를 복원했습니다.', 'Capture canceled and the page restored.'],
  ['전체 화면 캡처 실패: {detail}', 'Full-page capture failed: {detail|message}'],

  // Storage
  ['대상 사이트가 변경되어 조회를 중단했습니다.', 'Stopped reading storage because the target site changed.'],
  ['대상 사이트가 변경되어 저장을 중단했습니다.', 'Stopped saving because the target site changed.'],
  ['대상 사이트가 변경되어 삭제를 중단했습니다.', 'Stopped deleting because the target site changed.'],
  ['대상 사이트가 변경되어 전체 비우기를 중단했습니다.', 'Stopped clearing storage because the target site changed.'],
  ['원래 쿠키 값과 속성을 확인할 수 없습니다.', 'Could not verify the original cookie value and attributes.'],
  ['제한된 페이지에서는 Storage를 조회하거나 수정할 수 없습니다: {url}', 'Storage is unavailable on this restricted page: {url}'],
  ['대상 사이트가 변경되었습니다. 현재 사이트의 저장소를 다시 확인하세요.', 'The target site changed. Refresh storage for the current site.'],
  ['올바른 URL이 아닙니다: {url}', 'Invalid URL: {url}'],
  ['{area} 조회 결과가 비어 있습니다.', 'No results returned for {area}.'],
  ['Key는 비워둘 수 없습니다.', 'The key cannot be empty.'],
  ['페이지 컨텍스트에서 {area} 저장 결과를 받지 못했습니다.', 'The page did not return the result of saving {area}.'],
  ['{area} 저장 실패: {detail}', 'Could not save {area}: {detail|message}'],
  [
    '{area} "{key}" ({rename}) 저장 및 페이지 반영 확인 완료',
    'Saved {area} "{key}" ({rename}) and verified the change on the page.',
  ],
  ['{area} "{key}" 저장 및 페이지 반영 확인 완료', 'Saved {area} "{key}" and verified the change on the page.'],
  [
    '{area} "{key}" 저장 완료 (페이지 값 재확인 필요)',
    'Saved {area} "{key}". The value on the page still needs verification.',
  ],
  ['{area} 저장 오류: {detail}', 'Error saving {area}: {detail|message}'],
  ['페이지 컨텍스트에서 {area} 삭제 결과를 받지 못했습니다.', 'The page did not return the result of deleting from {area}.'],
  ['{area} 삭제 실패: {detail}', 'Could not delete from {area}: {detail|message}'],
  ['{area} "{key}" 삭제 및 페이지 반영 확인 완료', 'Deleted {area} "{key}" and verified the change on the page.'],
  ['{area} "{key}" 삭제 요청 완료', 'Requested deletion of {area} "{key}".'],
  ['{area} 삭제 오류: {detail}', 'Error deleting from {area}: {detail|message}'],
  ['페이지 컨텍스트에서 {area} 초기화 결과를 받지 못했습니다.', 'The page did not return the result of clearing {area}.'],
  ['{area} 초기화 실패: {detail}', 'Could not clear {area}: {detail|message}'],
  [
    '{area} 전체 비우기 완료 ({count}개 항목 제거 및 페이지 반영 확인)',
    'Cleared {area} and verified removal on the page. Items removed: {count}.',
  ],
  ['{area} 전체 비우기 오류: {detail}', 'Error clearing {area}: {detail|message}'],
  ['쿠키 Name은 비워둘 수 없습니다.', 'The cookie name cannot be empty.'],
  [
    '쿠키 Name에 세미콜론(;), 등호(=), 줄바꿈은 포함할 수 없습니다.',
    'A cookie name cannot contain semicolons (;), equals signs (=), or line breaks.',
  ],
  ['올바른 Domain 형식이 아닙니다: {domain}', 'Invalid domain: {domain}'],
  ['SameSite=None 쿠키는 반드시 Secure 속성이 활성화되어야 합니다.', 'SameSite=None cookies require the Secure attribute.'],
  [
    '__Host- 접두사 쿠키는 Secure=true, Path=/, HostOnly(선행 점 없음) 조건이 필요합니다.',
    '__Host- cookies require Secure=true, Path=/, and a host-only domain with no leading dot.',
  ],
  ['__Secure- 접두사 쿠키는 Secure 속성이 활성화되어야 합니다.', '__Secure- cookies require the Secure attribute.'],
  [
    '브라우저가 쿠키 저장을 거부했습니다. Domain, Path, Secure/SameSite 조건을 확인하세요.',
    'The browser rejected the cookie. Check its Domain, Path, Secure, and SameSite settings.',
  ],
  [
    '요청한 쿠키 범위가 적용되지 않았고 원본 복원에 실패했습니다: {detail}',
    'The requested cookie scope was not applied and the original could not be restored: {detail|message}',
  ],
  [
    '요청한 범위에서 쿠키 변경을 확인할 수 없습니다. 도메인과 경로를 확인하세요.',
    'Could not verify the cookie change in the requested scope. Check the domain and path.',
  ],
  [
    '새 쿠키 설정을 반영했지만 원본 쿠키를 제거하지 못했습니다.',
    'The new cookie was applied, but the original cookie could not be removed.',
  ],
  [
    '새 쿠키 설정을 반영했지만 원본 쿠키를 제거하지 못했습니다. 목록을 새로고침해 주세요.',
    'The new cookie was applied, but the original cookie could not be removed. Refresh the list.',
  ],
  [
    '새 쿠키 설정을 반영했지만 원본 쿠키를 제거하지 못했습니다. {detail}',
    'The new cookie was applied, but the original cookie could not be removed. {detail}',
  ],
  [
    '쿠키 "{name}" 변경은 적용되었습니다. 목록 갱신 오류: {detail}',
    'Cookie "{name}" was updated. Could not refresh the list: {detail}',
  ],
  [
    '쿠키 "{name}"의 만료 시간이 과거여서 즉시 만료(제거)되었습니다.',
    'Cookie "{name}" expired immediately because its expiration time was in the past.',
  ],
  [
    '쿠키 "{name}" 저장 및 즉시 반영 확인 완료 (Path: {path}, Expires: {expires})',
    'Cookie "{name}" was saved and verified (Path: {path}, Expires: {expires}).',
  ],
  [
    '쿠키 "{name}" 저장 완료 (현재 호스트 범위 밖 도메인일 수 있음: {domain})',
    'Cookie "{name}" was saved. Its domain may be outside the current host’s scope: {domain}',
  ],
  ['쿠키 저장 오류: {detail}', 'Error saving cookie: {detail|message}'],
  ['쿠키 "{name}" 삭제 및 반영 확인 완료', 'Cookie "{name}" was deleted and the change was verified.'],
  ['쿠키 "{name}" 삭제 요청 완료', 'Requested deletion of cookie "{name}".'],
  ['쿠키 "{name}"를 찾을 수 없거나 삭제할 수 없습니다.', 'Cookie "{name}" could not be found or deleted.'],
  ['쿠키 삭제 오류: {detail}', 'Error deleting cookie: {detail|message}'],
  ['현재 도메인 쿠키 전체 비우기 완료 ({count}개 제거 확인)', 'Cookies for this domain were cleared. Verified removals: {count}.'],
  ['쿠키 {removed}개 삭제됨 (남은 쿠키: {remaining}개)', 'Cookies deleted: {removed}. Remaining: {remaining}.'],
  ['쿠키 전체 비우기 오류: {detail}', 'Error clearing cookies: {detail|message}'],

  // Browser and page access
  [
    '페이지 접근 권한이 부족합니다. 확장 프로그램을 새로고침했는지 확인하고, chrome://extensions에서 DevLens의 사이트 액세스가 "모든 사이트에서"로 설정되어 있는지 확인해 주세요.',
    'Page access was denied. Reload the extension and check that DevLens site access is set to “On all sites” in chrome://extensions.',
  ],
  [
    '네트워크 오류 페이지(chrome-error)에서는 스크립트를 실행할 수 없습니다. 정상 로드된 웹페이지에서 다시 시도해 주세요.',
    'Scripts cannot run on a browser network error page (chrome-error). Try again on a page that loaded successfully.',
  ],
  [
    '브라우저 보호 페이지(chrome://, Chrome Web Store 등)에서는 보안 정책상 이 기능을 실행할 수 없습니다.',
    'Browser security policy blocks this feature on protected pages such as chrome:// URLs and the Chrome Web Store.',
  ],
  ['대상 탭이 이미 닫혔습니다.', 'The target tab has already closed.'],
  [
    '다른 디버거(예: Chrome DevTools)가 이 탭에 연결되어 있습니다. DevTools를 닫은 뒤 다시 시도해 주세요.',
    'Another debugger, such as Chrome DevTools, is attached to this tab. Close it and try again.',
  ],
  [
    '브라우저 보안 정책으로 인해 이 탭에는 디버거를 연결할 수 없습니다.',
    'Browser security policy prevents attaching a debugger to this tab.',
  ],
  [
    '창이 최소화되어 있거나 활성 웹 콘텐츠가 없어 화면을 캡처할 수 없습니다.',
    'The screen cannot be captured while the window is minimized or has no active web content.',
  ],
  ['보안 제한 페이지에서는 이 기능을 실행할 수 없습니다: {url}', 'This feature is unavailable on this restricted page: {url}'],
  ['페이지 스크립트에서 올바른 응답을 받지 못했습니다 ({type}).', 'The page script did not return a valid response ({type}).'],
  ['스크립트 주입 후 응답을 받지 못했습니다 ({type}).', 'The injected script did not return a response ({type}).'],

  // Content scripts and replay
  ['유효하지 않은 CSS Selector입니다: {selector}', 'Invalid CSS selector: {selector}'],
  ['요소를 찾지 못했습니다 ({seconds}초 초과): {selector}', 'Element not found after {seconds}s: {selector}'],
  ['유효하지 않은 CSS 선택자 · {selector}', 'Invalid CSS selector · {selector}'],
  ['요소 표시', 'Element is visible'],
  ['문구 “{text}” 표시', 'Text “{text}” is visible'],
  [
    '{seconds}초 동안 확인되지 않았습니다 · {selector} · 요소 표시',
    'Element did not become visible within {seconds}s · {selector}',
  ],
  [
    '{seconds}초 동안 확인되지 않았습니다 · {selector} · 문구 “{text}” 표시',
    'Expected text did not appear within {seconds}s · {selector} · “{text}”',
  ],
  ['검증', 'Assertion'],
  [
    '비밀번호가 마스킹 상태로 녹화되어 입력을 건너뛰었습니다. (원본 재생 시 마스킹 해제 후 녹화)',
    'Skipped the password input because it was recorded with masking. To replay the original input, record it with masking turned off.',
  ],
  ['입력할 수 없는 요소입니다: <{tag}>', 'Cannot enter a value in this element: <{tag}>'],
  ['비밀번호가 마스킹 상태로 녹화되어 입력을 건너뛰었습니다.', 'Skipped the password input because it was recorded with masking.'],
  ['브라우저 보안 정책상 파일 업로드는 자동 재생에서 건너뜁니다.', 'Skipped file upload during replay due to browser security policy.'],
  ['변경 이벤트를 적용할 수 없는 요소입니다: <{tag}>', 'Cannot apply a change event to this element: <{tag}>'],

  // Offscreen canvas
  ['스크린샷 캡처 세션이 초기화되지 않았습니다.', 'The screenshot capture session has not been initialized.'],
  ['Canvas PNG 인코딩에 실패했습니다.', 'Failed to encode the canvas as PNG.'],
  ['Offscreen Canvas 2D 컨텍스트를 생성할 수 없습니다.', 'Could not create the offscreen 2D canvas context.'],
  ['활성화된 캡처 Canvas 세션이 없습니다.', 'There is no active canvas capture session.'],
  ['완료할 캡처 Canvas 세션이 없습니다.', 'There is no canvas capture session to finish.'],

  // Performance and navigation labels
  ['양호', 'Good'],
  ['개선 필요', 'Needs improvement'],
  ['느림', 'Slow'],
  ['미측정', 'Not measured'],
  ['초기 페이지', 'Initial page'],
  ['SPA 이동', 'SPA navigation'],
  ['페이지 이동', 'Page navigation'],
  ['Hash 변경', 'Hash change'],
  ['히스토리 이동', 'History navigation'],

  // JSON comparison
  ['응답 본문을 기다리는 중입니다.', 'Waiting for the response body.'],
  ['본문이 잘려 전체 JSON을 비교할 수 없습니다.', 'The response was truncated. A full JSON comparison is unavailable.'],
  ['원본 캡처 본문이 없어 JSON을 비교할 수 없습니다.', 'The original captured body is unavailable for JSON comparison.'],
  ['바이너리 응답입니다.', 'This is a binary response.'],
  ['JSON 본문 인코딩을 읽을 수 없습니다.', 'Could not decode the JSON response body.'],
  [
    '숫자의 정밀도 또는 JSON 깊이 제한으로 정확히 비교할 수 없습니다.',
    'The numeric precision or JSON nesting depth exceeds the limit for an accurate comparison.',
  ],
  ['유효한 JSON 본문이 아닙니다.', 'The response body is not valid JSON.'],
  ['(없음)', '(missing)'],
  ['배열 [{count}]', 'Array [{count}]'],
  ['객체', 'Object'],
  ['추가', 'Added'],
  ['삭제', 'Removed'],
  ['타입 변경', 'Type changed'],
  ['값 변경', 'Value changed'],

  // Panel notices
  ['Session (브라우저 종료 시 만료)', 'Session (expires when the browser closes)'],
  ['녹화 가능한 활성 웹페이지 탭이 없습니다.', 'There is no active webpage tab to record.'],
  [
    '화면 공유가 종료되어 녹화가 완료되었습니다. 영상(.{ext}, {size})이 저장되었습니다.',
    'Screen sharing ended and the recording was saved (.{ext}, {size}).',
  ],
  [
    '화면 공유가 취소되어 DOM 액션만 녹화합니다. (영상 탭에서 다시 녹화 가능)',
    'Screen sharing was canceled. DOM actions are still being recorded. You can start a new recording from the Video tab.',
  ],
  ['{detail} (DOM 액션 녹화는 계속 진행됩니다.)', '{detail|message} (DOM action recording continues.)'],
  ['액션 + 탭 화면 영상({format}) 녹화가 시작되었습니다.', 'Recording actions and tab video ({format}).'],
  ['액션 + 화면 영상({format}) 녹화가 시작되었습니다.', 'Recording actions and screen video ({format}).'],
  [
    '녹화 완료! 액션 {count}개 + 영상(.{ext}, {size})이 준비되었습니다.',
    'Recording complete. Actions: {count}. Video ready (.{ext}, {size}).',
  ],
  [
    '화면 영상 인코딩 저장에 실패했습니다. 영상 탭에서 WebM 포맷으로 전환하거나 다시 녹화해 주세요.',
    'Could not save the encoded video. Switch to WebM in the Video tab or record again.',
  ],
  ['대상 탭에 연결할 수 없습니다.', 'Could not connect to the target tab.'],
  ['영상 파일 다운로드를 시작했습니다: {filename}', 'Video download started: {filename}'],
  ['녹화된 영상 미리보기를 삭제했습니다.', 'Recorded video preview removed.'],
  ['JSON 액션 시퀀스', 'JSON action sequence'],
  ['Playwright 테스트 코드', 'Playwright test code'],
  ['Puppeteer 테스트 코드', 'Puppeteer test code'],
  ['{label}를 클립보드에 복사했습니다.', 'Copied {label|message} to the clipboard.'],
  ['클립보드 복사에 실패했습니다. 브라우저 권한을 확인하세요.', 'Could not copy to the clipboard. Check browser permissions.'],
  ['JSON 파일을 다운로드했습니다: {filename}', 'JSON file downloaded: {filename}'],
  ['{framework} 테스트 파일을 다운로드했습니다: {filename}', '{framework} test file downloaded: {filename}'],
  [
    '브라우저 디버거 배너에서 취소되어 캡처가 중지되었습니다. 다시 시작하려면 "캡처 시작"을 누르세요.',
    'Capture stopped because the browser debugger banner was dismissed. Select Start capture to resume.',
  ],
  ['현재 탭의 성능 지표를 수집하는 중...', 'Collecting performance metrics for the current tab...'],
  ['페이지를 새로고침하고 재측정하는 중...', 'Reloading the page and measuring again...'],
  ['캡처 가능한 활성 웹페이지 탭이 없습니다.', 'There is no active webpage tab to capture.'],
  ['전체 페이지 캡처를 준비하는 중...', 'Preparing a full-page capture...'],
  ['현재 화면을 캡처하는 중...', 'Capturing the visible area...'],
  ['캡처가 취소되었습니다.', 'Capture canceled.'],
  ['병합된 PNG 이미지를 저장소에서 불러오지 못했습니다.', 'Could not load the stitched PNG from storage.'],
  ['캡처 처리 중 오류가 발생했습니다: {detail}', 'Capture processing error: {detail|message}'],
  ['PNG 파일 다운로드를 시작했습니다: {filename}', 'PNG download started: {filename}'],
  ['변경', 'Changed'],
  ['외부 쿠키 삭제 감지되어 자동 동기화됨 ("{name}")', 'Synced external cookie deletion ("{name}")'],
  ['외부 쿠키 변경 감지되어 자동 동기화됨 ("{name}")', 'Synced external cookie change ("{name}")'],
  ['페이지 {area} 변경 감지되어 자동 동기화됨{key}', 'Synced changes to the page’s {area}{key}'],
  ['저장소 데이터를 새로고침했습니다.', 'Storage refreshed.'],
  ['현재 사이트의 저장소를 다시 확인하세요.', 'Refresh storage for the current site.'],
  ['저장소 변경이 진행 중입니다.', 'A storage change is in progress.'],
  ['대상 사이트가 변경되었습니다.', 'The target site changed.'],
  [
    '이 브라우저 환경에서는 화면 녹화(getDisplayMedia)를 지원하지 않습니다.',
    'This browser does not support display capture (getDisplayMedia).',
  ],
  [
    '이 브라우저에서는 MediaRecorder 영상 녹화를 지원하지 않습니다.',
    'This browser does not support video recording with MediaRecorder.',
  ],
  ['MediaRecorder 초기화 실패: {detail}', 'Could not initialize MediaRecorder: {detail}'],
  ['이 브라우저에서는 화면 영상 녹화를 지원하지 않습니다.', 'This browser does not support screen recording.'],
  ['화면 영상 공유 선택이 취소되었습니다.', 'Screen sharing was canceled.'],
  ['화면 영상 녹화 시작 실패: {detail}', 'Could not start screen recording: {detail|message}'],

  // Docking
  ['오른쪽 사이드 패널을 열 대상 브라우저 창을 찾을 수 없습니다.', 'Could not find the browser window to dock the side panel.'],
  ['현재 브라우저 버전에서 사이드 패널 열기 API를 지원하지 않습니다.', 'This browser version does not support opening the side panel.'],
  [
    '오른쪽 창에 붙이지 못했습니다 (원래 브라우저 창이 닫혔을 수 있습니다): {detail}',
    'Could not dock the panel. The original browser window may have closed: {detail}',
  ],

  // AI session titles
  ['에러 진단 · {request}', 'Error diagnosis · {request}'],
  ['네트워크 분석 · {request}', 'Network analysis · {request}'],
  ['네트워크 에러 진단 (오류 {failed}건 / 총 {count}건)', 'Network error diagnosis (failed: {failed} of {count})'],
  ['네트워크 전체 분석 ({count}건)', 'Network analysis (requests: {count})'],
  ['TS 타입 · Zod 생성 · {request}', 'Generate TypeScript types and Zod schema · {request}'],
  ['성능 최적화 분석 · {page}', 'Performance audit · {page}'],
  ['{framework} E2E 코드 고도화 ({count} 스텝)', 'Improve {framework} E2E code (steps: {count})'],
  ['버그 리포트 생성 ({count} 스텝 · 에러 {failed}건)', 'Generate bug report (steps: {count} · errors: {failed})'],
  ['버그 리포트 생성 ({count} 스텝)', 'Generate bug report (steps: {count})'],
];

interface MessageTemplate {
  parts: string[];
  english: string;
}

const exactMessages = new Map<string, string>();
const templates: MessageTemplate[] = [];

for (const [korean, english] of messages) {
  // Alternating literal text and placeholder names, always beginning and ending with text.
  const parts = korean.split(/\{(\w+)\}/);
  if (parts.length === 1) {
    exactMessages.set(korean, english);
  } else {
    templates.push({ parts, english });
  }
}

// Limit open-ended patterns such as "{area} 저장 실패: {detail}" to actual DevLens values.
const fieldChoices: Partial<Record<string, readonly string[]>> = {
  area: ['localStorage', 'sessionStorage', 'Local Storage', 'Session Storage'],
  provider: ['Google Gemini', 'Gemini', 'OpenAI', 'Anthropic Claude', 'Claude'],
  framework: ['Playwright', 'Puppeteer'],
  label: ['JSON 액션 시퀀스', 'Playwright 테스트 코드', 'Puppeteer 테스트 코드'],
};
const integerFields = new Set([
  'count', 'failed', 'index', 'latency', 'passed', 'percent', 'remaining', 'removed',
  'seconds', 'status', 'tabId', 'warnings',
]);

function matchFields(message: string, parts: string[]): Map<string, string> | null {
  const prefix = parts[0];
  const suffix = parts[parts.length - 1];
  if (!message.startsWith(prefix) || !message.endsWith(suffix)) return null;

  const fields = new Map<string, string>();
  let start = prefix.length;
  for (let i = 1; i < parts.length; i += 2) {
    const name = parts[i];
    const nextLiteral = parts[i + 1];
    const end = i + 2 === parts.length
      ? message.length - suffix.length
      : message.indexOf(nextLiteral, start);
    if (end < start) return null;

    const value = message.slice(start, end);
    if (integerFields.has(name) && !/^\d+$/.test(value)) return null;
    const choices = fieldChoices[name];
    if (choices && !choices.includes(value)) return null;
    fields.set(name, value);
    start = end + nextLiteral.length;
  }
  return fields;
}

function translate(message: string, depth: number): string {
  const exact = exactMessages.get(message);
  if (exact !== undefined) return exact;
  if (depth >= 4 || !/[가-힣]/.test(message)) return message;

  for (const { parts, english } of templates) {
    const fields = matchFields(message, parts);
    if (!fields) continue;
    // Only fields explicitly marked as another DevLens notice may be translated.
    // The callback preserves literal replacement characters (e.g. "$&") in user data.
    return english.replace(/\{(\w+)(\|message)?\}/g, (_, name: string, nested?: string) => {
      const value = fields.get(name)!;
      return nested ? translate(value, depth + 1) : value;
    });
  }
  return message;
}

export function englishUiMessage(message: string): string {
  return translate(message, 0);
}

