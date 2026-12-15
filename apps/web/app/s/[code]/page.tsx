import { GuestMenu } from "./guest";
export const metadata = {
  title: "Shop menu | BillKart",
  referrer: "no-referrer" as const,
};
export default async function Page({
  params,
}: {
  params: Promise<{ code: string }>;
}) {
  const { code } = await params;
  return <GuestMenu key={code} code={code} />;
}
