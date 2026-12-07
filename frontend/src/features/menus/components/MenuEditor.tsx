import {useRef} from "react";

type MenuEditorProps = {
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
};

const toolButton =
  "flex h-6 min-w-6 cursor-pointer items-center justify-center rounded px-1.5 text-xs text-[#23404d] transition hover:bg-gray-200 disabled:cursor-not-allowed disabled:opacity-50";

// Text area with a small toolbar. The buttons write the Markdown subset the backend
// understands: **bold**, _italic_, "- item" and "  - sub item"
export default function MenuEditor({value, onChange, disabled}: MenuEditorProps) {
  const ref = useRef<HTMLTextAreaElement>(null);

  // replaces the selection with `text` and selects [selStart, selEnd) of the result
  const replace = (
    start: number,
    end: number,
    text: string,
    selStart: number,
    selEnd: number,
  ) => {
    onChange(value.slice(0, start) + text + value.slice(end));
    requestAnimationFrame(() => {
      const el = ref.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(selStart, selEnd);
    });
  };

  // **selection** or _selection_
  const wrap = (marker: string, placeholder: string) => {
    const el = ref.current;
    if (!el) return;
    const {selectionStart: s, selectionEnd: e} = el;
    const inner = value.slice(s, e) || placeholder;
    replace(
      s,
      e,
      `${marker}${inner}${marker}`,
      s + marker.length,
      s + marker.length + inner.length,
    );
  };

  // turns every selected line into a list item ("- ") or a sub item ("  - ")
  const prefixLines = (prefix: string) => {
    const el = ref.current;
    if (!el) return;
    const lineStart = value.lastIndexOf("\n", el.selectionStart - 1) + 1;
    const nextBreak = value.indexOf("\n", el.selectionEnd);
    const lineEnd = nextBreak === -1 ? value.length : nextBreak;
    const lines = value
      .slice(lineStart, lineEnd)
      .split("\n")
      .map((line) => prefix + line.replace(/^\s*[-*+]\s+/, "").trimStart());
    const text = lines.join("\n");
    replace(lineStart, lineEnd, text, lineStart + text.length, lineStart + text.length);
  };

  return (
    <div className="overflow-hidden rounded-md border border-gray-300 bg-white shadow-sm">
      <div
        role="toolbar"
        aria-label="Formatting"
        className="flex gap-1 border-b border-gray-200 bg-[#f1f3f5] px-2 py-1"
      >
        <button
          type="button"
          title="Bold"
          aria-label="Bold"
          disabled={disabled}
          onClick={() => wrap("**", "bold text")}
          className={`${toolButton} font-bold`}
        >
          B
        </button>
        <button
          type="button"
          title="Italic"
          aria-label="Italic"
          disabled={disabled}
          onClick={() => wrap("_", "italic text")}
          className={`${toolButton} italic`}
        >
          I
        </button>
        <button
          type="button"
          title="List item"
          aria-label="List item"
          disabled={disabled}
          onClick={() => prefixLines("- ")}
          className={toolButton}
        >
          •≡
        </button>
        <button
          type="button"
          title="Sub item"
          aria-label="Sub item"
          disabled={disabled}
          onClick={() => prefixLines("  - ")}
          className={toolButton}
        >
          ↳≡
        </button>
      </div>
      <textarea
        ref={ref}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        disabled={disabled}
        rows={10}
        aria-label="Menu content"
        placeholder={
          'Write the menu for this time slot (e.g. Starters, Main Course, Desserts) or click "Reuse Previous Menu"...\n\n' +
          "**Starters**\n- Polenta concia\n  - _vegetarian_"
        }
        className="block w-full resize-y px-3 py-2 font-mono text-sm text-[#23404d] outline-none placeholder:font-sans placeholder:italic placeholder:text-gray-400"
      />
    </div>
  );
}
