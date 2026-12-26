import Link from "next/link";

export default function NotFound() {
  return (
    <div className="min-h-[75vh] flex items-center justify-center p-6 bg-[#F8FAFC] dark:bg-[#000000]">
      <div className="max-w-md w-full surface-card p-8 text-center space-y-4">
        <h2 className="text-2xl font-bold text-[#14243A] dark:text-white">Page Not Found</h2>
        <p className="text-xs text-[#64748B] dark:text-[#A3A3A3]">
          The requested FranchiseBridge page could not be found.
        </p>
        <Link href="/" className="btn-primary inline-flex px-6 py-2.5 text-xs font-semibold">
          Return Home
        </Link>
      </div>
    </div>
  );
}
