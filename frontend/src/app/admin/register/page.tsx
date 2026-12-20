import Link from "next/link";
import { ShieldAlert, ArrowRight } from "lucide-react";

export default function AdminRegisterPage() {
  return (
    <div className="min-h-[75vh] bg-[#F8FAFC] dark:bg-[#000000] flex items-center justify-center py-12 px-4">
      <div className="max-w-md w-full surface-card p-8 space-y-5 text-center">
        <div className="w-12 h-12 rounded-xl bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800/60 mx-auto flex items-center justify-center">
          <ShieldAlert className="w-6 h-6 text-amber-600 dark:text-amber-400" />
        </div>
        <div className="space-y-2">
          <h1 className="text-xl font-bold text-[#14243A] dark:text-white">
            Internal Administrator Provisioning Only
          </h1>
          <p className="text-xs text-[#64748B] dark:text-[#A3A3A3] leading-relaxed">
            Public administrator registration is disabled. Admin, Broker, and Super Admin accounts are provisioned exclusively through authorized internal Super Admin workflows.
          </p>
        </div>
        <div className="pt-2 flex flex-col gap-2">
          <Link href="/login" className="btn-primary w-full py-2.5 text-xs font-semibold justify-center">
            Sign In to Existing Account
            <ArrowRight className="w-4 h-4 ml-1" />
          </Link>
          <Link href="/register" className="text-xs font-semibold text-[#3563FF] hover:underline py-1">
            Register as Investor or Franchisor
          </Link>
        </div>
      </div>
    </div>
  );
}
