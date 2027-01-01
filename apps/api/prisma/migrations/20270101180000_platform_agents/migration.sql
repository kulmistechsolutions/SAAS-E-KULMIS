-- Users of the platform console who register schools and earn a commission on
-- what those schools pay.
ALTER TYPE "PlatformAdminRole" ADD VALUE IF NOT EXISTS 'AGENT';

ALTER TABLE "platform_admins"
  ADD COLUMN "phone" TEXT,
  ADD COLUMN "isActive" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "permissions" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

-- Whose school it is, and from when: what it paid before that earns nothing.
ALTER TABLE "schools"
  ADD COLUMN "agentId" TEXT,
  ADD COLUMN "agentSince" TIMESTAMP(3);
CREATE INDEX "schools_agentId_idx" ON "schools"("agentId");
ALTER TABLE "schools" ADD CONSTRAINT "schools_agentId_fkey"
  FOREIGN KEY ("agentId") REFERENCES "platform_admins"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- What was agreed with this agent for each paid month of a plan.
CREATE TABLE "agent_rates" (
    "id" TEXT NOT NULL,
    "agentId" TEXT NOT NULL,
    "planId" TEXT NOT NULL,
    "amountUsd" DECIMAL(12,2) NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "agent_rates_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "agent_rates_amount_check" CHECK ("amountUsd" > 0),
    CONSTRAINT "agent_rates_agentId_fkey" FOREIGN KEY ("agentId") REFERENCES "platform_admins"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "agent_rates_planId_fkey" FOREIGN KEY ("planId") REFERENCES "subscription_plans"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "agent_rates_agentId_planId_key" ON "agent_rates"("agentId", "planId");

CREATE TABLE "agent_payouts" (
    "id" TEXT NOT NULL,
    "agentId" TEXT NOT NULL,
    "amountUsd" DECIMAL(12,2) NOT NULL,
    "payments" INTEGER NOT NULL,
    "method" TEXT,
    "note" TEXT,
    "paidByAdminId" TEXT NOT NULL,
    "paidByUsername" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "agent_payouts_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "agent_payouts_agentId_fkey" FOREIGN KEY ("agentId") REFERENCES "platform_admins"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "agent_payouts_agentId_createdAt_idx" ON "agent_payouts"("agentId", "createdAt");

-- One row for each payment that earned something. payoutId is empty until the
-- agent is paid; the balance is the sum of the empty ones, so paying them
-- brings it to zero by itself. The school's name is kept, not linked: a school
-- deleted later must not take away what was earned.
CREATE TABLE "agent_commissions" (
    "id" TEXT NOT NULL,
    "agentId" TEXT NOT NULL,
    "schoolId" TEXT NOT NULL,
    "schoolName" TEXT NOT NULL,
    "planName" TEXT NOT NULL,
    "orderId" TEXT,
    "months" INTEGER NOT NULL,
    "paidUsd" DECIMAL(12,2) NOT NULL,
    "rateUsd" DECIMAL(12,2) NOT NULL,
    "amountUsd" DECIMAL(12,2) NOT NULL,
    "paidAt" TIMESTAMP(3) NOT NULL,
    "note" TEXT,
    "payoutId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "agent_commissions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "agent_commissions_agentId_fkey" FOREIGN KEY ("agentId") REFERENCES "platform_admins"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "agent_commissions_payoutId_fkey" FOREIGN KEY ("payoutId") REFERENCES "agent_payouts"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
-- The same payment can never earn twice, whoever asks and however often.
CREATE UNIQUE INDEX "agent_commissions_orderId_key" ON "agent_commissions"("orderId");
CREATE INDEX "agent_commissions_agentId_payoutId_idx" ON "agent_commissions"("agentId", "payoutId");

-- Nothing a school's session may read: no grant and no policy.
DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['agent_rates', 'agent_payouts', 'agent_commissions'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON %I FROM app_user', t);
  END LOOP;
END $$;
