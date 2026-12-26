import type { Metadata } from "next";
import { DirectoryListPage } from "@/components/DirectoryListPage";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Directory" };

export default async function DirectoryPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return (
    <DirectoryListPage
      title="All Records"
      description="One searchable directory for customers, contacts, dealers, BMV offices and locations. Shared people are shown once."
      searchParams={await searchParams}
    />
  );
}
