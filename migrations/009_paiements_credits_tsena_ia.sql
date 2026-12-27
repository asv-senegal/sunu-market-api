-- Lot 3 (migration 009) : identité et visage, missions et négociations de Tsena IA, crédits, plafond de dépenses, durées de conservation

-- ---------- Prix minimum du vendeur ----------
-- Table à part : l'annonce publique est lue avec toutes ses colonnes, le prix minimum n'y figure donc jamais.
CREATE TABLE listing_floors (
  listing_id uuid PRIMARY KEY REFERENCES listings(id) ON DELETE CASCADE,
  country    text NOT NULL REFERENCES countries(code),
  floor_fcfa int  NOT NULL CHECK (floor_fcfa > 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (listing_id, country) REFERENCES listings (id, country)
);
CREATE TRIGGER a_pays BEFORE INSERT ON listing_floors FOR EACH ROW EXECUTE FUNCTION tsena_pays('listings', 'listing_id');

-- ---------- Missions d'achat ----------
CREATE TABLE missions (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  country     text NOT NULL REFERENCES countries(code),
  query       text NOT NULL,
  zone        text,
  budget_fcfa int  NOT NULL CHECK (budget_fcfa > 0),
  currency    text NOT NULL,
  credits     int  NOT NULL DEFAULT 0,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, country),
  FOREIGN KEY (user_id, country) REFERENCES users (id, country)
);
CREATE INDEX ON missions (user_id, created_at DESC);
CREATE TRIGGER a_pays BEFORE INSERT ON missions FOR EACH ROW EXECUTE FUNCTION tsena_pays('users', 'user_id');
CREATE TRIGGER b_monnaie BEFORE INSERT ON missions FOR EACH ROW EXECUTE FUNCTION tsena_monnaie();

CREATE TABLE mission_results (
  mission_id uuid NOT NULL REFERENCES missions(id) ON DELETE CASCADE,
  listing_id uuid NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
  country    text NOT NULL REFERENCES countries(code),
  position   int  NOT NULL,
  PRIMARY KEY (mission_id, listing_id),
  FOREIGN KEY (mission_id, country) REFERENCES missions (id, country) ON DELETE CASCADE,
  FOREIGN KEY (listing_id, country) REFERENCES listings (id, country) ON DELETE CASCADE
);
CREATE TRIGGER a_pays BEFORE INSERT ON mission_results FOR EACH ROW EXECUTE FUNCTION tsena_pays('missions', 'mission_id', 'listings', 'listing_id');

-- ---------- Négociations ----------
-- running : en cours ; agreed : prix trouvé, accord des deux membres attendu ; confirmed : commande créée ;
-- no_deal : pas d'accord ; declined : refusé par un membre ; stopped : reprise par un membre, coupure ou annonce indisponible
CREATE TABLE negotiations (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  listing_id      uuid NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
  buyer_id        uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  seller_id       uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  country         text NOT NULL REFERENCES countries(code),
  buyer_ai        boolean NOT NULL,                 -- l'IA de l'acheteur négocie ; faux : l'acheteur écrit lui-même
  budget_fcfa     int CHECK (budget_fcfa > 0),      -- connu de l'acheteur seul
  asking_fcfa     int NOT NULL CHECK (asking_fcfa > 0),
  buyer_offer     int,
  seller_offer    int,
  buyer_steps     int NOT NULL DEFAULT 0,
  seller_steps    int NOT NULL DEFAULT 0,
  rounds          int NOT NULL DEFAULT 0,
  turn            text NOT NULL DEFAULT 'buyer' CHECK (turn IN ('buyer','seller')),
  status          text NOT NULL DEFAULT 'running' CHECK (status IN ('running','agreed','confirmed','no_deal','declined','stopped')),
  price_fcfa      int,
  buyer_ok_at     timestamptz,
  seller_ok_at    timestamptz,
  delivery_mode   text,
  pay_method      text,
  order_id        uuid REFERENCES orders(id) ON DELETE SET NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (conversation_id, country) REFERENCES conversations (id, country) ON DELETE CASCADE,
  FOREIGN KEY (listing_id, country) REFERENCES listings (id, country) ON DELETE CASCADE,
  FOREIGN KEY (buyer_id, country) REFERENCES users (id, country),
  FOREIGN KEY (seller_id, country) REFERENCES users (id, country)
);
CREATE UNIQUE INDEX negotiations_open ON negotiations (conversation_id) WHERE status IN ('running','agreed');
CREATE INDEX ON negotiations (buyer_id, created_at DESC);
CREATE INDEX ON negotiations (seller_id, created_at DESC);
CREATE INDEX ON negotiations (updated_at) WHERE status IN ('running','agreed');
CREATE TRIGGER a_pays BEFORE INSERT ON negotiations FOR EACH ROW EXECUTE FUNCTION tsena_pays('conversations', 'conversation_id');

ALTER TABLE ai_actions DROP CONSTRAINT ai_actions_source_check;
ALTER TABLE ai_actions ADD CONSTRAINT ai_actions_source_check CHECK (source IN ('chatbot','assistant','moderation','kyc_precheck','mission','negotiation'));

-- ---------- Crédits : 600 par jour par défaut, arrêt à zéro ----------
ALTER TABLE ai_settings ALTER COLUMN daily_credit_cap SET DEFAULT 600;
ALTER TABLE ai_settings ALTER COLUMN min_balance_stop SET DEFAULT 0;
UPDATE ai_settings SET daily_credit_cap = 600 WHERE daily_credit_cap = 120;
UPDATE ai_settings SET min_balance_stop = 0 WHERE min_balance_stop = 100;

INSERT INTO settings (key, value, confirmed) VALUES
  ('smia_cost_search', '20', true), ('smia_cost_negotiation', '60', true), ('smia_cost_reply', '10', true),
  -- Plafond validé le 27/12/2026 : 200 000 FCFA par mois
  ('budget_sms_fcfa', '50000', true), ('budget_verification_fcfa', '105000', true), ('budget_ia_fcfa', '25000', true), ('budget_serveur_fcfa', '20000', true),
  ('cost_sms_fcfa', '10', false), ('cost_verification_fcfa', '202', false),
  -- Contrôle automatique de l'identité : après la réponse de la Commission des Données Personnelles
  ('identity_auto_enabled', 'false', false)
ON CONFLICT (key) DO NOTHING;
-- Les pièces d'identité ne sont plus jamais envoyées au modèle de langage
DELETE FROM settings WHERE key = 'smia_kyc_precheck_enabled';

-- ---------- Vérification d'identité ----------
ALTER TABLE verifications ADD COLUMN auto_status text CHECK (auto_status IN ('waiting','passed','doubt'));
ALTER TABLE verifications ADD COLUMN auto_checks jsonb;
ALTER TABLE verifications ADD COLUMN auto_checked_at timestamptz;
ALTER TABLE verifications ADD COLUMN doc_fingerprint text;          -- empreinte protégée du numéro de pièce, jamais le numéro
CREATE INDEX ON verifications (doc_fingerprint) WHERE doc_fingerprint IS NOT NULL;

-- ---------- Dépenses de la plateforme ----------
CREATE TABLE expenses (
  month date NOT NULL,
  item  text NOT NULL CHECK (item IN ('sms','verification')),
  count int  NOT NULL DEFAULT 0,
  fcfa  numeric(12,2) NOT NULL DEFAULT 0,
  PRIMARY KEY (month, item)
);
CREATE TABLE budget_alerts (                          -- une alerte par mois, par poste et par seuil
  month   date NOT NULL,
  item    text NOT NULL,
  level   int  NOT NULL CHECK (level IN (80,100)),
  sent_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (month, item, level)
);

-- ---------- Demande de note, 24 h après la remise ----------
ALTER TABLE orders ADD COLUMN completed_at timestamptz;
ALTER TABLE orders ADD COLUMN review_asked_at timestamptz;
UPDATE orders SET completed_at = updated_at, review_asked_at = now() WHERE status = 'completed';
CREATE INDEX ON orders (completed_at) WHERE completed_at IS NOT NULL AND review_asked_at IS NULL;

-- ---------- Durées de conservation ----------
ALTER TABLE users DROP CONSTRAINT users_status_check;
ALTER TABLE users ADD CONSTRAINT users_status_check CHECK (status IN ('active','suspended','moved','deleted'));
ALTER TABLE users ADD COLUMN deleted_at timestamptz;
ALTER TABLE listings ADD COLUMN purged_at timestamptz;
CREATE TABLE daily_tasks (name text PRIMARY KEY, last_run timestamptz NOT NULL);

-- Journal d'audit gardé un an. La dernière empreinte supprimée reste, pour que la suite du journal se contrôle encore.
CREATE TABLE audit_anchor (
  one       boolean PRIMARY KEY DEFAULT true CHECK (one),
  last_id   bigint NOT NULL,
  hash      text,
  purged_at timestamptz NOT NULL DEFAULT now()
);
CREATE OR REPLACE FUNCTION audit_no_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND current_setting('tsena.purge_audit', true) = 'on' AND OLD.created_at < now() - interval '1 year' THEN RETURN OLD; END IF;
  RAISE EXCEPTION 'audit_log est en ajout seul';
END $$;
CREATE FUNCTION purge_audit() RETURNS int LANGUAGE plpgsql AS $$
DECLARE last record; n int;
BEGIN
  -- Début du journal seulement, sans trou : tout ce qui précède la première ligne de moins d'un an
  SELECT id, hash INTO last FROM audit_log
    WHERE id < coalesce((SELECT min(id) FROM audit_log WHERE created_at >= now() - interval '1 year'), 9223372036854775807)
      AND id < (SELECT max(id) FROM audit_log)           -- la dernière ligne reste toujours : la suivante s'y rattache
    ORDER BY id DESC LIMIT 1;
  IF NOT FOUND THEN RETURN 0; END IF;
  INSERT INTO audit_anchor (last_id, hash) VALUES (last.id, last.hash)
    ON CONFLICT (one) DO UPDATE SET last_id = EXCLUDED.last_id, hash = EXCLUDED.hash, purged_at = now();
  PERFORM set_config('tsena.purge_audit', 'on', true);
  DELETE FROM audit_log WHERE id <= last.id;
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM set_config('tsena.purge_audit', 'off', true);
  RETURN n;
END $$;
