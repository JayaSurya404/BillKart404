import { Access, type AccessProps } from "../login/access";

export const metadata = { title: "Sign Up | BillKart" };

export default async function Signup({ searchParams }: AccessProps) {
  return <Access query={await searchParams} signup />;
}
