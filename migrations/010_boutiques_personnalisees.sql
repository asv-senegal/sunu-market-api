-- Mise à jour 2 (migration 010) : types de vendeurs, position et personnalisation des boutiques, caractéristiques des annonces, boutiques provisoires

ALTER TABLE shops
  ADD COLUMN kind        text NOT NULL DEFAULT 'online' CHECK (kind IN ('individual','online','fixed')),
  ADD COLUMN provisional boolean NOT NULL DEFAULT false,   -- exemple de l'équipe : signalé partout, sans commande ni message
  ADD COLUMN region      text,
  ADD COLUMN commune     text,
  ADD COLUMN address     text,
  -- Position donnée par le vendeur lui-même, jamais relevée à son insu
  ADD COLUMN lat         double precision CHECK (lat BETWEEN -90 AND 90),
  ADD COLUMN lng         double precision CHECK (lng BETWEEN -180 AND 180),
  ADD COLUMN logo        text,
  ADD COLUMN theme       jsonb NOT NULL DEFAULT '{}',      -- couleur, modèle, annonce du jour, réseaux
  ADD COLUMN delivery_zones jsonb NOT NULL DEFAULT '[]',   -- [{ zone, price, delay }]
  ADD CONSTRAINT shops_position CHECK ((lat IS NULL) = (lng IS NULL));
CREATE INDEX ON shops (country) WHERE provisional;

ALTER TABLE listings ADD COLUMN attributes jsonb NOT NULL DEFAULT '{}';
CREATE INDEX ON listings USING gin (attributes);
