import { useMemo } from 'react';
import type { ReactNode } from 'react';

interface JsonViewerProps {
  formattedJson: string;
}

const MAX_HIGHLIGHT_CHARS = 150_000;

// Safe JSON tokenizer regex (operates on JSON.stringify(val, null, 2) output)
const JSON_TOKEN_REGEX =
  /("(?:\\u[a-fA-F0-9]{4}|\\[^u]|[^\\"])*"(?:\s*:)?|\b(?:true|false|null)\b|-?\d+(?:\.\d*)?(?:[eE][+-]?\d+)?)/g;

function highlightJsonToNodes(source: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let keyIdx = 0;

  JSON_TOKEN_REGEX.lastIndex = 0;
  while ((match = JSON_TOKEN_REGEX.exec(source)) !== null) {
    const start = match.index;
    const token = match[0];

    if (start > lastIndex) {
      nodes.push(source.slice(lastIndex, start));
    }

    let className = 'json-number';
    if (token.startsWith('"')) {
      if (token.endsWith(':')) {
        // Keep trailing colon outside key color for crispness
        const keyPart = token.slice(0, -1);
        nodes.push(
          <span key={`k-${keyIdx++}`} className="json-key">
            {keyPart}
          </span>,
        );
        nodes.push(':');
        lastIndex = start + token.length;
        continue;
      }
      className = 'json-string';
    } else if (token === 'true' || token === 'false') {
      className = 'json-boolean';
    } else if (token === 'null') {
      className = 'json-null';
    }

    nodes.push(
      <span key={`t-${keyIdx++}`} className={className}>
        {token}
      </span>,
    );
    lastIndex = start + token.length;
  }

  if (lastIndex < source.length) {
    nodes.push(source.slice(lastIndex));
  }

  return nodes;
}

export function JsonViewer({ formattedJson }: JsonViewerProps) {
  const rendered = useMemo(() => {
    if (formattedJson.length > MAX_HIGHLIGHT_CHARS) {
      return formattedJson;
    }
    return highlightJsonToNodes(formattedJson);
  }, [formattedJson]);

  return <pre className="net-code-block net-json-block">{rendered}</pre>;
}
