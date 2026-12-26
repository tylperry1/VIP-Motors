import type { Metadata } from "next";
import { DirectoryListPage } from "@/components/DirectoryListPage";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Directory Customers" };

export default async function DirectoryCustomersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return (
    <DirectoryListPage
      fixedType="customer"
      title="Customers"
      description="Customer profiles connected to vehicles, deals, title transactions, documents and activity."
      searchParams={await searchParams}
    />
  );
}
