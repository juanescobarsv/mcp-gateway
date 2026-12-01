import { StubPage } from "@/components/stub-page";

export default function ApprovalsPage() {
  return (
    <StubPage
      title="Approvals"
      meta="Risky calls held for a human decision"
      empty="Nothing awaiting approval"
    >
      Calls that need approval queue here for an approver.
    </StubPage>
  );
}
