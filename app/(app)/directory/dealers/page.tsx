import type { Metadata } from "next";
import { DirectoryListPage } from "@/components/DirectoryListPage";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Directory Dealers" };

export default async function DirectoryDealersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return (
    <DirectoryListPage
      fixedType="dealer"
      title="Dealers"
      description="Dealer organizations with licensing, locations, contacts, wholesale history, documents and title relationships."
      searchParams={await searchParams}
    />
  );
}
