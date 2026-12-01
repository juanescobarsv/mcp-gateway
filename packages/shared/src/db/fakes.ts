import type { Db } from "./client.js";
import { crmCustomers } from "./schema.js";

export const CRM_CUSTOMERS = [
  {
    id: 1,
    name: "Avery Example",
    email: "avery.example@example.com",
    phone: "555-010-0101",
    ssn: "900-12-3456",
  },
  {
    id: 2,
    name: "Blake Sample",
    email: "blake.sample@example.com",
    phone: "555-010-0102",
    ssn: "900-65-4321",
  },
  {
    id: 3,
    name: "Casey Demo",
    email: "casey.demo@example.com",
    phone: "555-010-0103",
    ssn: "900-11-2222",
  },
];

export async function seedFakes(db: Db): Promise<void> {
  await db.insert(crmCustomers).values(CRM_CUSTOMERS).onConflictDoNothing();
}
