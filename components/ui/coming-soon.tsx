import type { ElementType } from 'react';

export function ComingSoon({
    icon: Icon,
    title,
    description,
}: {
    icon: ElementType;
    title: string;
    description: string;
}) {
    return (
        <div className="flex flex-col gap-8">
            <div>
                <h2 className="text-2xl font-bold tracking-tight">{title}</h2>
                <p className="text-zinc-500">{description}</p>
            </div>
            <div className="flex flex-col items-center justify-center gap-3 py-24 border border-dashed border-zinc-800/50 rounded-2xl text-zinc-600">
                <Icon size={32} />
                <span className="text-sm">This workspace hasn&apos;t been built yet.</span>
            </div>
        </div>
    );
}
