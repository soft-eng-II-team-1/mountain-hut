export default function WarningIcon({className = "h-4 w-4"}: {className?: string}) {
  return (
    <svg viewBox="0 0 24 24" className={`${className} fill-current`} aria-hidden="true">
      <path d="M12 2 1 21h22L12 2zm1 15h-2v2h2v-2zm0-7h-2v5h2v-5z" fillRule="evenodd" />
    </svg>
  );
}
