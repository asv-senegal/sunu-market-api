-- Tsena Market v0.4 (migration 007) : nouvelle marque, notes dans les deux sens

-- Nouvelles commandes : TS-…  (les références SM-… déjà émises restent valables)
ALTER TABLE orders ALTER COLUMN ref SET DEFAULT ('TS-' || nextval('order_seq')::text);

-- Liens des notifications déjà envoyées : nouvelles adresses des pages
UPDATE notifications SET link = replace(replace(link, '/ma-boutique/sm-ia', '/ma-boutique/tsena-ia'), '/ma-boutique/sm-chat', '/ma-boutique/tsena-chat')
  WHERE link LIKE '/ma-boutique/sm-%';

-- Notes : un avis s'ouvre quand les deux membres ont noté, ou après ce délai si l'un des deux ne note pas
INSERT INTO settings (key, value, confirmed) VALUES ('review_open_days', '14', false) ON CONFLICT (key) DO NOTHING;

-- Prix validés le 27/12/2026 : 100 FCFA par jour pour chaque format de visibilité, 4 000 crédits pour 1 000 FCFA.
-- Un prix déjà réglé par l'administrateur n'est pas remplacé.
UPDATE settings SET value = '100', confirmed = true, updated_at = now()
  WHERE key IN ('featured_price_per_day_fcfa', 'campaign_price_per_day_fcfa', 'ad_price_per_day_fcfa') AND value = 'null';
UPDATE settings SET confirmed = true WHERE key = 'smia_credits_per_1000_fcfa' AND value = '4000';

CREATE INDEX IF NOT EXISTS reviews_target_idx ON reviews (target_id, created_at DESC);

-- Titres des catégories : « & » à la place de « Et » (les adresses des pages ne changent pas)
UPDATE categories SET name = replace(name, ' Et ', ' & ') WHERE name LIKE '% Et %';
UPDATE subcategories SET name = replace(name, ' Et ', ' & ') WHERE name LIKE '% Et %';
