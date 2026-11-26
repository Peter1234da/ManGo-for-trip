-- Explicit applicability for a whole place, one part, or a mixed statement.
-- NULL preserves legacy facts whose applicability has not been reviewed.
ALTER TABLE knowledge_facts ADD COLUMN subject TEXT;
