import type { Metadata } from "next";
import { DirectoryListPage } from "@/components/DirectoryListPage";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Directory BMV Offices" };

export default async function DirectoryBmvOfficesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return (
    <DirectoryListPage
      fixedType="bmv_office"
      title="BMV Offices"
      description="BMV offices, submission details, clerks, documents and related title transactions."
      searchParams={await searchParams}
    />
  );
}
