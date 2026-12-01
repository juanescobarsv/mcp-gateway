import { APP_NAME } from "@/lib/version";

export default function Home() {
  return (
    <main className="p-6">
      <h1 className="font-mono text-lg">{APP_NAME}</h1>
      <p className="text-sm">
        Governance layer between AI agents and company tools. Scaffold only.
      </p>
    </main>
  );
}
