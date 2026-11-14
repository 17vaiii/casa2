// src/hooks/useAuditLog.ts
import { useMutation } from "@tanstack/react-query";
import {
  createRecommendationAudit,
  verifyRecommendation,
  getRecommendationAudit,
} from "@api/client";
import type { VerificationRequest, AuditRequest } from "@api/types";

export function useAuditLog() {
  const createAudit = useMutation({
    mutationFn: (request: AuditRequest) => createRecommendationAudit(request),
  });

  const verifyAudit = useMutation({
    mutationFn: ({ auditId, verification }: { auditId: string; verification: VerificationRequest }) =>
      verifyRecommendation(auditId, verification),
  });

  const fetchAudit = useMutation({
    mutationFn: (auditId: string) => getRecommendationAudit(auditId),
  });

  const recordManagerReview = (
    auditId: string,
    status: "acknowledged" | "reviewed",
    synthetic = false
  ) => {
    verifyAudit.mutate({
      auditId,
      verification: {
        verified: false,
        outcome: "manager_review",
        details: {
          review_status: status,
          theft_confirmed: false,
          synthetic_demonstration: synthetic,
        },
      },
    });
  };

  return {
    createAudit,
    verifyAudit,
    fetchAudit,
    recordManagerReview,
  };
}