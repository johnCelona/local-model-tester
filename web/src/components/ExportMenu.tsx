import { toJson, toMarkdown, type ExportInput } from '../export';
import { download, timestamp } from '../util';

interface Props {
  build: () => ExportInput;
  filename: string;
  disabled?: boolean;
  disabledReason?: string;
}

export function ExportMenu({ build, filename, disabled, disabledReason }: Props) {
  const title = disabled ? disabledReason : undefined;
  return (
    <div className="row gap-s">
      <button
        className="ghost small"
        disabled={disabled}
        title={title ?? 'Download as Markdown (renders nicely on GitHub)'}
        onClick={() => download(`${filename}-${timestamp()}.md`, toMarkdown(build()))}
      >
        Export .md
      </button>
      <button
        className="ghost small"
        disabled={disabled}
        title={title ?? 'Download raw results as JSON'}
        onClick={() => download(`${filename}-${timestamp()}.json`, toJson(build()), 'application/json')}
      >
        Export .json
      </button>
    </div>
  );
}
