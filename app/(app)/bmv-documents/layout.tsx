import { BmvSubnav } from "@/components/BmvSubnav";

export default function BmvDocumentsLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="mx-auto max-w-7xl">
      <BmvSubnav />
      <div className="mt-4">{children}</div>
    </div>
  );
}
