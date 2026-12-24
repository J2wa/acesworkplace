-- Refined p5_membership trigger:
-- Branch 1: Leads-linked projects (wz_links) strictly require p5_eligible.
-- Branch 2: Direct Workzone projects (non-wz_links) allow active, fully onboarded employees
-- directly (and enforce project-specific p5_tests qualifications when wz_staffing configures needs)
-- while blocking restricted/unapproved p5_people, unsigned contracts, incomplete onboarding, or exited users.
DROP TRIGGER IF EXISTS p5_membership;--> statement-breakpoint
CREATE TRIGGER p5_membership BEFORE INSERT ON project_assignments
 WHEN (
  EXISTS(SELECT 1 FROM wz_links WHERE project_id=NEW.project_id)
  AND NOT EXISTS(SELECT 1 FROM p5_eligible WHERE project_id=NEW.project_id AND employee_id=NEW.user_id)
 )
 OR (
  NOT EXISTS(SELECT 1 FROM wz_links WHERE project_id=NEW.project_id)
  AND NOT EXISTS(SELECT 1 FROM p5_eligible WHERE project_id=NEW.project_id AND employee_id=NEW.user_id)
  AND (
    EXISTS(SELECT 1 FROM p5_people WHERE employee=NEW.user_id)
    OR EXISTS(SELECT 1 FROM wz_staffing w, json_each(w.needs) WHERE w.project_id=NEW.project_id)
  )
  AND NOT EXISTS(
    SELECT 1 FROM users u
    JOIN projects j ON j.id=NEW.project_id
    WHERE u.id=NEW.user_id
      AND j.status='active'
      AND u.active=1
      AND u.role='EMPLOYEE'
      AND (u.password_hash IS NOT NULL OR u.google_sub IS NOT NULL)
      AND NOT EXISTS(SELECT 1 FROM deleted_records WHERE (entity='users' AND entity_id=u.id) OR (entity='projects' AND entity_id=j.id))
      AND NOT EXISTS(SELECT 1 FROM user_onboarding WHERE user_id=u.id AND require_password_change=1)
      AND NOT EXISTS(SELECT 1 FROM contract_templates t WHERE NOT EXISTS(
        SELECT 1 FROM contract_assignments a JOIN contract_signatures s ON s.assignment_id=a.id
        WHERE a.template_id=t.id AND a.user_id=u.id))
      AND NOT EXISTS(SELECT 1 FROM p5_exit WHERE employee=u.id)
      AND NOT EXISTS(SELECT 1 FROM p5_people pp WHERE pp.employee=u.id AND (pp.approved_by IS NULL OR pp.restricted=1))
      AND (
        NOT EXISTS(SELECT 1 FROM wz_staffing w, json_each(w.needs) WHERE w.project_id=NEW.project_id)
        OR EXISTS(
          SELECT 1 FROM wz_staffing w, json_each(w.needs) n
          JOIN p5_tests pt ON pt.project=NEW.project_id
            AND pt.test=json_extract(n.value,'$.qualificationTest')
            AND pt.passed=1
            AND (pt.person=u.id OR pt.person IN (SELECT person FROM p5_people WHERE employee=u.id AND approved_by IS NOT NULL))
          WHERE w.project_id=NEW.project_id
        )
      )
  )
 )
 BEGIN SELECT RAISE(ABORT,'workforce_denied'); END;
