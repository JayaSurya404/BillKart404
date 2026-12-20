import { Access, type AccessProps } from "./access";

export const metadata = { title: "Sign In | BillKart" };

export default async function Login({ searchParams }: AccessProps) {
  return <Access query={await searchParams} signup={false} />;
}
