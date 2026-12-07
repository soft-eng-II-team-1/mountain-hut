import type {ReactNode} from "react";

type PageHeaderProps = {
  title: string;
  subtitle?: string;
  // shown on the right of the title, e.g. a button
  action?: ReactNode;
};

export default function PageHeader({title, subtitle, action}: PageHeaderProps) {
  return (
    <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
      <div>
        <h1 className="text-2xl font-semibold">{title}</h1>
        {subtitle && <p className="text-sm">{subtitle}</p>}
      </div>
      {action}
    </div>
  );
}
