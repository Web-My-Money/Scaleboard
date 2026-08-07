export default function Loading() {
  return (
    <main className="p-8" aria-busy="true" aria-live="polite">
      <div className="flex flex-col gap-4 max-w-4xl">
        <div className="skeleton h-8 w-64" />
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="skeleton h-24" />
          <div className="skeleton h-24" />
          <div className="skeleton h-24" />
        </div>
        <div className="skeleton h-48" />
      </div>
      <span className="sr-only">Loading…</span>
    </main>
  );
}
