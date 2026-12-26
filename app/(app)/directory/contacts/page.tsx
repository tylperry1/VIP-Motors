import type { Metadata } from "next";
import { DirectoryListPage } from "@/components/DirectoryListPage";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Directory Contacts" };

export default async function DirectoryContactsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return (
    <DirectoryListPage
      fixedType="contact"
      title="Contacts"
      description="Shared people records. One person can hold customer, dealer, BMV clerk, employee or other roles."
      searchParams={await searchParams}
    />
  );
}
