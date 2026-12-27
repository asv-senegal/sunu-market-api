-- Lot 2, Pays & Langues : pays, personnes, un compte par personne et par pays, séparation des marchés dans la base.
-- Aucune donnée n'est perdue : tout ce qui existe déjà appartient au Sénégal (SN).

-- ---------- Pays ----------
-- Un pays s'ouvre par réglage (écran « Pays & Langues » de l'administration), sans modifier le code.
CREATE TABLE countries (
  code          text PRIMARY KEY CHECK (code ~ '^[A-Z]{2}$'),
  name_fr       text NOT NULL,
  name_en       text NOT NULL,
  currency      text NOT NULL,                        -- code ISO 4217
  decimals      int  NOT NULL DEFAULT 0,              -- décimales de la monnaie
  dial_code     text NOT NULL,                        -- indicatif, ex. +221
  timezone      text,                                 -- ex. Africa/Dakar, nécessaire pour ouvrir le pays
  fcfa_rate     numeric CHECK (fcfa_rate > 0),        -- valeur de 1 FCFA dans la monnaie du pays (1 en zone FCFA)
  phone_pattern text,                                 -- numéro national accepté ; vide : de 6 à 12 chiffres
  phone_example text,
  languages     text[] NOT NULL DEFAULT '{fr,en}',
  pay_methods   text[] NOT NULL DEFAULT '{cash}' CHECK (pay_methods <@ '{wave,orange_money,cash}'::text[] AND cardinality(pay_methods) > 0),
  prices        jsonb NOT NULL DEFAULT '{}',          -- tarifs propres au pays ; à défaut, ceux de la table settings (en FCFA)
  state         text NOT NULL DEFAULT 'soon' CHECK (state IN ('open','soon')),
  opened_at     timestamptz
);
-- Noms, indicatifs et monnaies : projet world-countries, licence ODbL (https://github.com/mledoze/countries).
INSERT INTO countries (code, name_fr, name_en, currency, decimals, dial_code, timezone, fcfa_rate) VALUES
('AF','Afghanistan','Afghanistan','AFN',2,'+93',NULL,NULL),
('AO','Angola','Angola','AOA',2,'+244',NULL,NULL),
('AL','Albanie','Albania','ALL',2,'+355',NULL,NULL),
('AD','Andorre','Andorra','EUR',2,'+376',NULL,NULL),
('AE','Émirats arabes unis','United Arab Emirates','AED',2,'+971',NULL,NULL),
('AR','Argentine','Argentina','ARS',2,'+54',NULL,NULL),
('AM','Arménie','Armenia','AMD',2,'+374',NULL,NULL),
('AG','Antigua-et-Barbuda','Antigua and Barbuda','XCD',2,'+1268',NULL,NULL),
('AU','Australie','Australia','AUD',2,'+61',NULL,NULL),
('AT','Autriche','Austria','EUR',2,'+43',NULL,NULL),
('AZ','Azerbaïdjan','Azerbaijan','AZN',2,'+994',NULL,NULL),
('BI','Burundi','Burundi','BIF',0,'+257',NULL,NULL),
('BE','Belgique','Belgium','EUR',2,'+32',NULL,NULL),
('BJ','Bénin','Benin','XOF',0,'+229','Africa/Porto-Novo',1),
('BF','Burkina Faso','Burkina Faso','XOF',0,'+226','Africa/Ouagadougou',1),
('BD','Bangladesh','Bangladesh','BDT',2,'+880',NULL,NULL),
('BG','Bulgarie','Bulgaria','BGN',2,'+359',NULL,NULL),
('BH','Bahreïn','Bahrain','BHD',2,'+973',NULL,NULL),
('BS','Bahamas','Bahamas','BSD',2,'+1242',NULL,NULL),
('BA','Bosnie-Herzégovine','Bosnia and Herzegovina','BAM',2,'+387',NULL,NULL),
('BY','Biélorussie','Belarus','BYN',2,'+375',NULL,NULL),
('BZ','Belize','Belize','BZD',2,'+501',NULL,NULL),
('BO','Bolivie','Bolivia','BOB',2,'+591',NULL,NULL),
('BR','Brésil','Brazil','BRL',2,'+55',NULL,NULL),
('BB','Barbade','Barbados','BBD',2,'+1246',NULL,NULL),
('BN','Brunei','Brunei','BND',2,'+673',NULL,NULL),
('BT','Bhoutan','Bhutan','BTN',2,'+975',NULL,NULL),
('BW','Botswana','Botswana','BWP',2,'+267',NULL,NULL),
('CF','République centrafricaine','Central African Republic','XAF',0,'+236','Africa/Bangui',1),
('CA','Canada','Canada','CAD',2,'+1',NULL,NULL),
('CH','Suisse','Switzerland','CHF',2,'+41',NULL,NULL),
('CL','Chili','Chile','CLP',0,'+56',NULL,NULL),
('CN','Chine','China','CNY',2,'+86',NULL,NULL),
('CI','Côte d’Ivoire','Ivory Coast','XOF',0,'+225','Africa/Abidjan',1),
('CM','Cameroun','Cameroon','XAF',0,'+237','Africa/Douala',1),
('CD','Congo (Rép. dém.)','DR Congo','CDF',2,'+243',NULL,NULL),
('CG','Congo','Republic of the Congo','XAF',0,'+242','Africa/Brazzaville',1),
('CO','Colombie','Colombia','COP',2,'+57',NULL,NULL),
('KM','Comores','Comoros','KMF',0,'+269',NULL,NULL),
('CV','Îles du Cap-Vert','Cape Verde','CVE',2,'+238',NULL,NULL),
('CR','Costa Rica','Costa Rica','CRC',2,'+506',NULL,NULL),
('CU','Cuba','Cuba','CUC',2,'+53',NULL,NULL),
('CY','Chypre','Cyprus','EUR',2,'+357',NULL,NULL),
('CZ','Tchéquie','Czechia','CZK',2,'+420',NULL,NULL),
('DE','Allemagne','Germany','EUR',2,'+49',NULL,NULL),
('DJ','Djibouti','Djibouti','DJF',0,'+253',NULL,NULL),
('DM','Dominique','Dominica','XCD',2,'+1767',NULL,NULL),
('DK','Danemark','Denmark','DKK',2,'+45',NULL,NULL),
('DO','République dominicaine','Dominican Republic','DOP',2,'+1',NULL,NULL),
('DZ','Algérie','Algeria','DZD',2,'+213',NULL,NULL),
('EC','Équateur','Ecuador','USD',2,'+593',NULL,NULL),
('EG','Égypte','Egypt','EGP',2,'+20',NULL,NULL),
('ER','Érythrée','Eritrea','ERN',2,'+291',NULL,NULL),
('ES','Espagne','Spain','EUR',2,'+34',NULL,NULL),
('EE','Estonie','Estonia','EUR',2,'+372',NULL,NULL),
('ET','Éthiopie','Ethiopia','ETB',2,'+251',NULL,NULL),
('FI','Finlande','Finland','EUR',2,'+358',NULL,NULL),
('FJ','Fidji','Fiji','FJD',2,'+679',NULL,NULL),
('FR','France','France','EUR',2,'+33',NULL,NULL),
('FM','Micronésie','Micronesia','USD',2,'+691',NULL,NULL),
('GA','Gabon','Gabon','XAF',0,'+241','Africa/Libreville',1),
('GB','Royaume-Uni','United Kingdom','GBP',2,'+44',NULL,NULL),
('GE','Géorgie','Georgia','GEL',2,'+995',NULL,NULL),
('GH','Ghana','Ghana','GHS',2,'+233',NULL,NULL),
('GN','Guinée','Guinea','GNF',0,'+224',NULL,NULL),
('GP','Guadeloupe','Guadeloupe','EUR',2,'+590',NULL,NULL),
('GM','Gambie','Gambia','GMD',2,'+220',NULL,NULL),
('GW','Guinée-Bissau','Guinea-Bissau','XOF',0,'+245','Africa/Bissau',1),
('GQ','Guinée équatoriale','Equatorial Guinea','XAF',0,'+240','Africa/Malabo',1),
('GR','Grèce','Greece','EUR',2,'+30',NULL,NULL),
('GD','Grenade','Grenada','XCD',2,'+1473',NULL,NULL),
('GT','Guatemala','Guatemala','GTQ',2,'+502',NULL,NULL),
('GF','Guyane','French Guiana','EUR',2,'+594',NULL,NULL),
('GY','Guyana','Guyana','GYD',2,'+592',NULL,NULL),
('HK','Hong Kong','Hong Kong','HKD',2,'+852',NULL,NULL),
('HN','Honduras','Honduras','HNL',2,'+504',NULL,NULL),
('HR','Croatie','Croatia','EUR',2,'+385',NULL,NULL),
('HT','Haïti','Haiti','HTG',2,'+509',NULL,NULL),
('HU','Hongrie','Hungary','HUF',2,'+36',NULL,NULL),
('ID','Indonésie','Indonesia','IDR',2,'+62',NULL,NULL),
('IN','Inde','India','INR',2,'+91',NULL,NULL),
('IE','Irlande','Ireland','EUR',2,'+353',NULL,NULL),
('IR','Iran','Iran','IRR',2,'+98',NULL,NULL),
('IQ','Irak','Iraq','IQD',2,'+964',NULL,NULL),
('IS','Islande','Iceland','ISK',0,'+354',NULL,NULL),
('IL','Israël','Israel','ILS',2,'+972',NULL,NULL),
('IT','Italie','Italy','EUR',2,'+39',NULL,NULL),
('JM','Jamaïque','Jamaica','JMD',2,'+1876',NULL,NULL),
('JO','Jordanie','Jordan','JOD',2,'+962',NULL,NULL),
('JP','Japon','Japan','JPY',0,'+81',NULL,NULL),
('KZ','Kazakhstan','Kazakhstan','KZT',2,'+7',NULL,NULL),
('KE','Kenya','Kenya','KES',2,'+254',NULL,NULL),
('KG','Kirghizistan','Kyrgyzstan','KGS',2,'+996',NULL,NULL),
('KH','Cambodge','Cambodia','KHR',2,'+855',NULL,NULL),
('KI','Kiribati','Kiribati','AUD',2,'+686',NULL,NULL),
('KN','Saint-Christophe-et-Niévès','Saint Kitts and Nevis','XCD',2,'+1869',NULL,NULL),
('KR','Corée du Sud','South Korea','KRW',0,'+82',NULL,NULL),
('XK','Kosovo','Kosovo','EUR',2,'+383',NULL,NULL),
('KW','Koweït','Kuwait','KWD',2,'+965',NULL,NULL),
('LA','Laos','Laos','LAK',2,'+856',NULL,NULL),
('LB','Liban','Lebanon','LBP',2,'+961',NULL,NULL),
('LR','Liberia','Liberia','LRD',2,'+231',NULL,NULL),
('LY','Libye','Libya','LYD',2,'+218',NULL,NULL),
('LC','Sainte-Lucie','Saint Lucia','XCD',2,'+1758',NULL,NULL),
('LI','Liechtenstein','Liechtenstein','CHF',2,'+423',NULL,NULL),
('LK','Sri Lanka','Sri Lanka','LKR',2,'+94',NULL,NULL),
('LS','Lesotho','Lesotho','LSL',2,'+266',NULL,NULL),
('LT','Lituanie','Lithuania','EUR',2,'+370',NULL,NULL),
('LU','Luxembourg','Luxembourg','EUR',2,'+352',NULL,NULL),
('LV','Lettonie','Latvia','EUR',2,'+371',NULL,NULL),
('MA','Maroc','Morocco','MAD',2,'+212',NULL,NULL),
('MC','Monaco','Monaco','EUR',2,'+377',NULL,NULL),
('MD','Moldavie','Moldova','MDL',2,'+373',NULL,NULL),
('MG','Madagascar','Madagascar','MGA',2,'+261',NULL,NULL),
('MV','Maldives','Maldives','MVR',2,'+960',NULL,NULL),
('MX','Mexique','Mexico','MXN',2,'+52',NULL,NULL),
('MH','Îles Marshall','Marshall Islands','USD',2,'+692',NULL,NULL),
('MK','Macédoine du Nord','North Macedonia','MKD',2,'+389',NULL,NULL),
('ML','Mali','Mali','XOF',0,'+223','Africa/Bamako',1),
('MT','Malte','Malta','EUR',2,'+356',NULL,NULL),
('MM','Birmanie','Myanmar','MMK',2,'+95',NULL,NULL),
('ME','Monténégro','Montenegro','EUR',2,'+382',NULL,NULL),
('MN','Mongolie','Mongolia','MNT',2,'+976',NULL,NULL),
('MZ','Mozambique','Mozambique','MZN',2,'+258',NULL,NULL),
('MR','Mauritanie','Mauritania','MRU',2,'+222',NULL,NULL),
('MQ','Martinique','Martinique','EUR',2,'+596',NULL,NULL),
('MU','Île Maurice','Mauritius','MUR',2,'+230',NULL,NULL),
('MW','Malawi','Malawi','MWK',2,'+265',NULL,NULL),
('MY','Malaisie','Malaysia','MYR',2,'+60',NULL,NULL),
('YT','Mayotte','Mayotte','EUR',2,'+262',NULL,NULL),
('NA','Namibie','Namibia','NAD',2,'+264',NULL,NULL),
('NC','Nouvelle-Calédonie','New Caledonia','XPF',0,'+687',NULL,NULL),
('NE','Niger','Niger','XOF',0,'+227','Africa/Niamey',1),
('NG','Nigéria','Nigeria','NGN',2,'+234',NULL,NULL),
('NI','Nicaragua','Nicaragua','NIO',2,'+505',NULL,NULL),
('NL','Pays-Bas','Netherlands','EUR',2,'+31',NULL,NULL),
('NO','Norvège','Norway','NOK',2,'+47',NULL,NULL),
('NP','Népal','Nepal','NPR',2,'+977',NULL,NULL),
('NR','Nauru','Nauru','AUD',2,'+674',NULL,NULL),
('NZ','Nouvelle-Zélande','New Zealand','NZD',2,'+64',NULL,NULL),
('OM','Oman','Oman','OMR',2,'+968',NULL,NULL),
('PK','Pakistan','Pakistan','PKR',2,'+92',NULL,NULL),
('PA','Panama','Panama','PAB',2,'+507',NULL,NULL),
('PE','Pérou','Peru','PEN',2,'+51',NULL,NULL),
('PH','Philippines','Philippines','PHP',2,'+63',NULL,NULL),
('PW','Palaos (Palau)','Palau','USD',2,'+680',NULL,NULL),
('PG','Papouasie-Nouvelle-Guinée','Papua New Guinea','PGK',2,'+675',NULL,NULL),
('PL','Pologne','Poland','PLN',2,'+48',NULL,NULL),
('PR','Porto Rico','Puerto Rico','USD',2,'+1',NULL,NULL),
('KP','Corée du Nord','North Korea','KPW',2,'+850',NULL,NULL),
('PT','Portugal','Portugal','EUR',2,'+351',NULL,NULL),
('PY','Paraguay','Paraguay','PYG',0,'+595',NULL,NULL),
('PS','Palestine','Palestine','EGP',2,'+970',NULL,NULL),
('PF','Polynésie française','French Polynesia','XPF',0,'+689',NULL,NULL),
('QA','Qatar','Qatar','QAR',2,'+974',NULL,NULL),
('RE','Réunion','Réunion','EUR',2,'+262',NULL,NULL),
('RO','Roumanie','Romania','RON',2,'+40',NULL,NULL),
('RU','Russie','Russia','RUB',2,'+7',NULL,NULL),
('RW','Rwanda','Rwanda','RWF',0,'+250',NULL,NULL),
('SA','Arabie Saoudite','Saudi Arabia','SAR',2,'+966',NULL,NULL),
('SD','Soudan','Sudan','SDG',2,'+249',NULL,NULL),
('SN','Sénégal','Senegal','XOF',0,'+221','Africa/Dakar',1),
('SG','Singapour','Singapore','SGD',2,'+65',NULL,NULL),
('SB','Îles Salomon','Solomon Islands','SBD',2,'+677',NULL,NULL),
('SL','Sierra Leone','Sierra Leone','SLL',2,'+232',NULL,NULL),
('SV','Salvador','El Salvador','USD',2,'+503',NULL,NULL),
('SM','Saint-Marin','San Marino','EUR',2,'+378',NULL,NULL),
('SO','Somalie','Somalia','SOS',2,'+252',NULL,NULL),
('RS','Serbie','Serbia','RSD',2,'+381',NULL,NULL),
('SS','Soudan du Sud','South Sudan','SSP',2,'+211',NULL,NULL),
('ST','São Tomé et Príncipe','São Tomé and Príncipe','STN',2,'+239',NULL,NULL),
('SR','Surinam','Suriname','SRD',2,'+597',NULL,NULL),
('SK','Slovaquie','Slovakia','EUR',2,'+421',NULL,NULL),
('SI','Slovénie','Slovenia','EUR',2,'+386',NULL,NULL),
('SE','Suède','Sweden','SEK',2,'+46',NULL,NULL),
('SZ','Swaziland','Eswatini','SZL',2,'+268',NULL,NULL),
('SC','Seychelles','Seychelles','SCR',2,'+248',NULL,NULL),
('SY','Syrie','Syria','SYP',2,'+963',NULL,NULL),
('TD','Tchad','Chad','XAF',0,'+235','Africa/Ndjamena',1),
('TG','Togo','Togo','XOF',0,'+228','Africa/Lome',1),
('TH','Thaïlande','Thailand','THB',2,'+66',NULL,NULL),
('TJ','Tadjikistan','Tajikistan','TJS',2,'+992',NULL,NULL),
('TM','Turkménistan','Turkmenistan','TMT',2,'+993',NULL,NULL),
('TL','Timor oriental','Timor-Leste','USD',2,'+670',NULL,NULL),
('TO','Tonga','Tonga','TOP',2,'+676',NULL,NULL),
('TT','Trinité-et-Tobago','Trinidad and Tobago','TTD',2,'+1868',NULL,NULL),
('TN','Tunisie','Tunisia','TND',2,'+216',NULL,NULL),
('TR','Turquie','Türkiye','TRY',2,'+90',NULL,NULL),
('TV','Tuvalu','Tuvalu','AUD',2,'+688',NULL,NULL),
('TW','Taïwan','Taiwan','TWD',2,'+886',NULL,NULL),
('TZ','Tanzanie','Tanzania','TZS',2,'+255',NULL,NULL),
('UG','Ouganda','Uganda','UGX',0,'+256',NULL,NULL),
('UA','Ukraine','Ukraine','UAH',2,'+380',NULL,NULL),
('UY','Uruguay','Uruguay','UYU',2,'+598',NULL,NULL),
('US','États-Unis','United States','USD',2,'+1',NULL,NULL),
('UZ','Ouzbékistan','Uzbekistan','UZS',2,'+998',NULL,NULL),
('VA','Cité du Vatican','Vatican City','EUR',2,'+3',NULL,NULL),
('VC','Saint-Vincent-et-les-Grenadines','Saint Vincent and the Grenadines','XCD',2,'+1784',NULL,NULL),
('VE','Venezuela','Venezuela','VES',2,'+58',NULL,NULL),
('VN','Viêt Nam','Vietnam','VND',0,'+84',NULL,NULL),
('VU','Vanuatu','Vanuatu','VUV',0,'+678',NULL,NULL),
('WS','Samoa','Samoa','WST',2,'+685',NULL,NULL),
('YE','Yémen','Yemen','YER',2,'+967',NULL,NULL),
('ZA','Afrique du Sud','South Africa','ZAR',2,'+27',NULL,NULL),
('ZM','Zambie','Zambia','ZMW',2,'+260',NULL,NULL),
('ZW','Zimbabwe','Zimbabwe','BWP',2,'+263',NULL,NULL);
-- Sénégal : ouvert. Mobiles 70, 71, 75, 76, 77, 78.
UPDATE countries SET state = 'open', opened_at = now(), phone_pattern = '^7[015678][0-9]{7}$', phone_example = '77 123 45 67',
  pay_methods = '{wave,orange_money,cash}' WHERE code = 'SN';
-- Côte d'Ivoire : prête, à ouvrir par l'administration. Mobiles à dix chiffres : 01, 05, 07.
UPDATE countries SET phone_pattern = '^0[157][0-9]{8}$', phone_example = '07 12 34 56 78', pay_methods = '{wave,orange_money,cash}' WHERE code = 'CI';

-- ---------- Personnes : une identité, un compte par pays ----------
CREATE TABLE persons (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE users ADD COLUMN person_id uuid REFERENCES persons(id);
ALTER TABLE users ADD COLUMN country text NOT NULL DEFAULT 'SN' REFERENCES countries(code);
ALTER TABLE users ADD COLUMN language text NOT NULL DEFAULT 'fr' CHECK (language IN ('fr','en'));
-- Déménagement : l'ancien compte est fermé et désigne le nouveau
ALTER TABLE users ADD COLUMN moved_to uuid REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE users DROP CONSTRAINT users_status_check;
ALTER TABLE users ADD CONSTRAINT users_status_check CHECK (status IN ('active','suspended','moved'));
INSERT INTO persons (id, created_at) SELECT id, created_at FROM users;
UPDATE users SET person_id = id;
ALTER TABLE users ALTER COLUMN person_id SET NOT NULL;
ALTER TABLE users ADD CONSTRAINT users_person_country UNIQUE (person_id, country);
ALTER TABLE users ADD CONSTRAINT users_id_country UNIQUE (id, country);
CREATE INDEX users_moved_to_idx ON users (moved_to) WHERE moved_to IS NOT NULL;

-- Un compte créé sans personne désignée ouvre une nouvelle personne
CREATE FUNCTION tsena_personne() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.person_id IS NULL THEN
    INSERT INTO persons DEFAULT VALUES RETURNING id INTO NEW.person_id;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER users_personne BEFORE INSERT ON users FOR EACH ROW EXECUTE FUNCTION tsena_personne();

-- ---------- Seconde barrière : la base refuse une ligne d'un autre pays ----------
-- Chaque ligne porte son pays. S'il n'est pas donné, il vient du compte, de la boutique ou de la conversation d'origine.
-- Les clés (identifiant, pays) empêchent ensuite de relier deux lignes de pays différents, même si l'API se trompe.
CREATE FUNCTION tsena_pays() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE i int := 0; parent uuid;
BEGIN
  WHILE NEW.country IS NULL AND i < TG_NARGS LOOP
    parent := (to_jsonb(NEW) ->> TG_ARGV[i + 1])::uuid;
    IF parent IS NOT NULL THEN
      EXECUTE format('SELECT country FROM %I WHERE id = $1', TG_ARGV[i]) INTO NEW.country USING parent;
    END IF;
    i := i + 2;
  END LOOP;
  RETURN NEW;
END $$;
CREATE FUNCTION tsena_monnaie() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.currency IS NULL THEN SELECT currency INTO NEW.currency FROM countries WHERE code = NEW.country; END IF;
  RETURN NEW;
END $$;

ALTER TABLE shops ADD COLUMN country text NOT NULL DEFAULT 'SN' REFERENCES countries(code);
ALTER TABLE shops ALTER COLUMN country DROP DEFAULT;
ALTER TABLE shops ADD CONSTRAINT shops_id_country UNIQUE (id, country);
ALTER TABLE subscriptions ADD COLUMN country text NOT NULL DEFAULT 'SN' REFERENCES countries(code);
ALTER TABLE subscriptions ALTER COLUMN country DROP DEFAULT;
ALTER TABLE subscriptions ADD COLUMN currency text NOT NULL DEFAULT 'XOF';
ALTER TABLE subscriptions ALTER COLUMN currency DROP DEFAULT;
ALTER TABLE listings ADD COLUMN country text NOT NULL DEFAULT 'SN' REFERENCES countries(code);
ALTER TABLE listings ALTER COLUMN country DROP DEFAULT;
ALTER TABLE listings ADD COLUMN currency text NOT NULL DEFAULT 'XOF';
ALTER TABLE listings ALTER COLUMN currency DROP DEFAULT;
ALTER TABLE listings ADD CONSTRAINT listings_id_country UNIQUE (id, country);
ALTER TABLE favorites ADD COLUMN country text NOT NULL DEFAULT 'SN' REFERENCES countries(code);
ALTER TABLE favorites ALTER COLUMN country DROP DEFAULT;
ALTER TABLE conversations ADD COLUMN country text NOT NULL DEFAULT 'SN' REFERENCES countries(code);
ALTER TABLE conversations ALTER COLUMN country DROP DEFAULT;
ALTER TABLE conversations ADD CONSTRAINT conversations_id_country UNIQUE (id, country);
ALTER TABLE messages ADD COLUMN country text NOT NULL DEFAULT 'SN' REFERENCES countries(code);
ALTER TABLE messages ALTER COLUMN country DROP DEFAULT;
ALTER TABLE orders ADD COLUMN country text NOT NULL DEFAULT 'SN' REFERENCES countries(code);
ALTER TABLE orders ALTER COLUMN country DROP DEFAULT;
ALTER TABLE orders ADD COLUMN currency text NOT NULL DEFAULT 'XOF';
ALTER TABLE orders ALTER COLUMN currency DROP DEFAULT;
ALTER TABLE orders ADD CONSTRAINT orders_id_country UNIQUE (id, country);
ALTER TABLE reviews ADD COLUMN country text NOT NULL DEFAULT 'SN' REFERENCES countries(code);
ALTER TABLE reviews ALTER COLUMN country DROP DEFAULT;
ALTER TABLE reports ADD COLUMN country text NOT NULL DEFAULT 'SN' REFERENCES countries(code);
ALTER TABLE reports ALTER COLUMN country DROP DEFAULT;
ALTER TABLE payments ADD COLUMN country text NOT NULL DEFAULT 'SN' REFERENCES countries(code);
ALTER TABLE payments ALTER COLUMN country DROP DEFAULT;
ALTER TABLE payments ADD COLUMN currency text NOT NULL DEFAULT 'XOF';
ALTER TABLE payments ALTER COLUMN currency DROP DEFAULT;
ALTER TABLE promotions ADD COLUMN country text NOT NULL DEFAULT 'SN' REFERENCES countries(code);
ALTER TABLE promotions ALTER COLUMN country DROP DEFAULT;
ALTER TABLE shops
  ADD CONSTRAINT shops_owner_id_pays FOREIGN KEY (owner_id, country) REFERENCES users (id, country);
CREATE TRIGGER a_pays BEFORE INSERT ON shops FOR EACH ROW EXECUTE FUNCTION tsena_pays('users', 'owner_id');
ALTER TABLE subscriptions
  ADD CONSTRAINT subscriptions_shop_id_pays FOREIGN KEY (shop_id, country) REFERENCES shops (id, country);
CREATE TRIGGER a_pays BEFORE INSERT ON subscriptions FOR EACH ROW EXECUTE FUNCTION tsena_pays('shops', 'shop_id');
CREATE TRIGGER b_monnaie BEFORE INSERT ON subscriptions FOR EACH ROW EXECUTE FUNCTION tsena_monnaie();
ALTER TABLE listings
  ADD CONSTRAINT listings_shop_id_pays FOREIGN KEY (shop_id, country) REFERENCES shops (id, country);
CREATE TRIGGER a_pays BEFORE INSERT ON listings FOR EACH ROW EXECUTE FUNCTION tsena_pays('shops', 'shop_id');
CREATE TRIGGER b_monnaie BEFORE INSERT ON listings FOR EACH ROW EXECUTE FUNCTION tsena_monnaie();
ALTER TABLE favorites
  ADD CONSTRAINT favorites_user_id_pays FOREIGN KEY (user_id, country) REFERENCES users (id, country),
  ADD CONSTRAINT favorites_listing_id_pays FOREIGN KEY (listing_id, country) REFERENCES listings (id, country);
CREATE TRIGGER a_pays BEFORE INSERT ON favorites FOR EACH ROW EXECUTE FUNCTION tsena_pays('users', 'user_id', 'listings', 'listing_id');
ALTER TABLE conversations
  ADD CONSTRAINT conversations_buyer_id_pays FOREIGN KEY (buyer_id, country) REFERENCES users (id, country),
  ADD CONSTRAINT conversations_seller_id_pays FOREIGN KEY (seller_id, country) REFERENCES users (id, country),
  ADD CONSTRAINT conversations_listing_id_pays FOREIGN KEY (listing_id, country) REFERENCES listings (id, country);
CREATE TRIGGER a_pays BEFORE INSERT ON conversations FOR EACH ROW EXECUTE FUNCTION tsena_pays('users', 'buyer_id', 'users', 'seller_id', 'listings', 'listing_id');
ALTER TABLE messages
  ADD CONSTRAINT messages_conversation_id_pays FOREIGN KEY (conversation_id, country) REFERENCES conversations (id, country),
  ADD CONSTRAINT messages_sender_id_pays FOREIGN KEY (sender_id, country) REFERENCES users (id, country);
CREATE TRIGGER a_pays BEFORE INSERT ON messages FOR EACH ROW EXECUTE FUNCTION tsena_pays('conversations', 'conversation_id', 'users', 'sender_id');
ALTER TABLE orders
  ADD CONSTRAINT orders_buyer_id_pays FOREIGN KEY (buyer_id, country) REFERENCES users (id, country),
  ADD CONSTRAINT orders_seller_id_pays FOREIGN KEY (seller_id, country) REFERENCES users (id, country),
  ADD CONSTRAINT orders_listing_id_pays FOREIGN KEY (listing_id, country) REFERENCES listings (id, country),
  ADD CONSTRAINT orders_conversation_id_pays FOREIGN KEY (conversation_id, country) REFERENCES conversations (id, country);
CREATE TRIGGER a_pays BEFORE INSERT ON orders FOR EACH ROW EXECUTE FUNCTION tsena_pays('users', 'buyer_id', 'users', 'seller_id', 'listings', 'listing_id', 'conversations', 'conversation_id');
CREATE TRIGGER b_monnaie BEFORE INSERT ON orders FOR EACH ROW EXECUTE FUNCTION tsena_monnaie();
ALTER TABLE reviews
  ADD CONSTRAINT reviews_order_id_pays FOREIGN KEY (order_id, country) REFERENCES orders (id, country),
  ADD CONSTRAINT reviews_author_id_pays FOREIGN KEY (author_id, country) REFERENCES users (id, country),
  ADD CONSTRAINT reviews_target_id_pays FOREIGN KEY (target_id, country) REFERENCES users (id, country);
CREATE TRIGGER a_pays BEFORE INSERT ON reviews FOR EACH ROW EXECUTE FUNCTION tsena_pays('orders', 'order_id', 'users', 'author_id', 'users', 'target_id');
ALTER TABLE reports
  ADD CONSTRAINT reports_reporter_id_pays FOREIGN KEY (reporter_id, country) REFERENCES users (id, country),
  ADD CONSTRAINT reports_reported_user_id_pays FOREIGN KEY (reported_user_id, country) REFERENCES users (id, country);
CREATE TRIGGER a_pays BEFORE INSERT ON reports FOR EACH ROW EXECUTE FUNCTION tsena_pays('users', 'reporter_id', 'users', 'reported_user_id');
ALTER TABLE payments
  ADD CONSTRAINT payments_user_id_pays FOREIGN KEY (user_id, country) REFERENCES users (id, country),
  ADD CONSTRAINT payments_shop_id_pays FOREIGN KEY (shop_id, country) REFERENCES shops (id, country);
CREATE TRIGGER a_pays BEFORE INSERT ON payments FOR EACH ROW EXECUTE FUNCTION tsena_pays('users', 'user_id', 'shops', 'shop_id');
CREATE TRIGGER b_monnaie BEFORE INSERT ON payments FOR EACH ROW EXECUTE FUNCTION tsena_monnaie();
ALTER TABLE promotions
  ADD CONSTRAINT promotions_shop_id_pays FOREIGN KEY (shop_id, country) REFERENCES shops (id, country),
  ADD CONSTRAINT promotions_listing_id_pays FOREIGN KEY (listing_id, country) REFERENCES listings (id, country);
CREATE TRIGGER a_pays BEFORE INSERT ON promotions FOR EACH ROW EXECUTE FUNCTION tsena_pays('shops', 'shop_id', 'listings', 'listing_id');

CREATE INDEX listings_country_idx ON listings (country, status, created_at DESC);
CREATE INDEX shops_country_idx ON shops (country, status);
CREATE INDEX users_country_idx ON users (country, created_at DESC);
CREATE INDEX orders_country_idx ON orders (country, created_at DESC);
CREATE INDEX payments_country_idx ON payments (country, created_at DESC);

-- L'adresse d'une boutique est propre à son pays : /sn/b/nom et /ci/b/nom peuvent coexister
ALTER TABLE shops DROP CONSTRAINT shops_slug_key;
ALTER TABLE shops ADD CONSTRAINT shops_country_slug UNIQUE (country, slug);
ALTER TABLE shops DROP CONSTRAINT shops_status_check;
ALTER TABLE shops ADD CONSTRAINT shops_status_check CHECK (status IN ('active','suspended','moved'));
-- Annonce arrivée par déménagement : un prix local est demandé avant de la remettre en ligne
ALTER TABLE listings ADD COLUMN price_to_confirm boolean NOT NULL DEFAULT false;

-- ---------- Catégories en anglais ----------
ALTER TABLE categories ADD COLUMN name_en text;
ALTER TABLE subcategories ADD COLUMN name_en text;
ALTER TABLE subcategories ADD COLUMN items_en text[] NOT NULL DEFAULT '{}';
UPDATE categories c SET name_en = v.name_en FROM (VALUES
('femmes','Women'),
('hommes','Men'),
('enfants','Children'),
('maison-et-bureau','Home & Office'),
('electronique','Electronics'),
('artisanat','Crafts'),
('boutiques','Shops'),
('supermarche','Supermarket'),
('livres-et-loisirs','Books & Leisure'),
('sports-et-sante','Sports & Health'),
('voitures','Cars'),
('autres-categories','Other Categories')
) v (slug, name_en) WHERE c.slug = v.slug;
UPDATE subcategories s SET name_en = v.name_en, items_en = v.items_en::text[] FROM categories c, (VALUES
('femmes','vetements','Clothing','{"Coats and jackets","jumpers and sweatshirts","blazers and suits","dresses","skirts","tops and T-shirts","trousers","shorts","jumpsuits","swimwear","lingerie","maternity","sportswear"}'),
('femmes','tenues-traditionnelles','Traditional Wear','{"Boubous","taille-basse outfits","wax print sets","bazin","ceremonial wear","Tabaski and Korité outfits"}'),
('femmes','chaussures','Shoes','{"Heels and pumps","flat shoes","ballet flats","sandals","trainers","ankle boots","mules and clogs","flip-flops","sports shoes"}'),
('femmes','sacs','Bags','{"Handbags","shoulder bags","backpacks","tote bags","clutches","purses","make-up bags","travel bags"}'),
('femmes','accessoires','Accessories','{"Jewellery","watches","belts","sunglasses","scarves and shawls","headscarves and turbans","hats","hair accessories"}'),
('femmes','beaute','Beauty','{"Make-up","perfumes","face care","body care","hair care","manicure and nail polish","beauty accessories","gift sets"}'),
('femmes','meches-et-perruques','Hair Extensions & Wigs','{"Hair weaves","wigs","extensions","hairdressing accessories"}'),
('hommes','vetements','Clothing','{"Jeans","coats and jackets","tops and T-shirts","suits and blazers","jumpers and sweatshirts","trousers","shorts","underwear and socks","swimwear","sportswear","pyjamas"}'),
('hommes','tenues-traditionnelles','Traditional Wear','{"Grand boubous","kaftans","three-piece sets","ceremonial wear"}'),
('hommes','chaussures','Shoes','{"Loafers and boat shoes","dress shoes","trainers","sports shoes","sandals","babouches","flip-flops","boots"}'),
('hommes','accessoires','Accessories','{"Ties and pocket squares","bags and satchels","jewellery","belts","watches","sunglasses","hats and caps"}'),
('hommes','soins','Grooming','{"Face care","hair and beard care","body care","perfumes","shaving and hair removal","gift sets"}'),
('enfants','vetements-filles','Girls'' Clothing','{"Baby girl","outerwear","dresses","skirts","tops","trousers","pyjamas","party wear"}'),
('enfants','vetements-garcons','Boys'' Clothing','{"Baby boy","outerwear","shirts and T-shirts","trousers and shorts","pyjamas","party wear"}'),
('enfants','chaussures-enfants','Children''s Shoes','{"Baby shoes","trainers","sandals","school shoes"}'),
('enfants','jeux-et-jouets','Games & Toys','{"Early learning toys","educational games","dolls and figures","building sets","soft toys","outdoor toys"}'),
('enfants','puericulture','Nursery','{"Pushchairs","baby carriers","high chairs","car seats","children''s furniture","baby safety"}'),
('enfants','soins-et-alimentation-bebe','Baby Care & Feeding','{"Nappies","bath and skin care","bottles and feeding","baby health"}'),
('enfants','scolarite','School','{"School bags","school supplies","children''s books and textbooks"}'),
('enfants','grossesse-et-maternite','Pregnancy & Maternity','{"Maternity clothing","nursing pillows","maternity accessories"}'),
('maison-et-bureau','decoration','Decoration','{"Rugs","cushions","vases","mirrors","clocks","candles","artificial plants","wall art"}'),
('maison-et-bureau','textiles-et-literie','Textiles & Bedding','{"Bed linen","blankets","curtains","table linen","towels","mosquito nets"}'),
('maison-et-bureau','meubles','Furniture','{"Living room","bedroom","dining room","storage","outdoor furniture"}'),
('maison-et-bureau','cuisine-et-arts-de-la-table','Kitchen & Tableware','{"Utensils","tableware","cooking and baking","food storage","flasks"}'),
('maison-et-bureau','electromenager','Appliances','{"Refrigerators","freezers","washing machines","cookers","small kitchen appliances","irons"}'),
('maison-et-bureau','climatisation-et-ventilation','Air Conditioning & Fans','{"Fans","air conditioners","air purifiers"}'),
('maison-et-bureau','eclairage','Lighting','{"Lamps","light fittings","ceiling lights","bulbs","solar lamps"}'),
('maison-et-bureau','salle-de-bain-et-entretien','Bathroom & Cleaning','{"Bathroom accessories","cleaning products and tools"}'),
('maison-et-bureau','bricolage-et-jardin','DIY & Garden','{"Tools","hardware","plumbing","electrical","gardening"}'),
('maison-et-bureau','fetes-et-celebrations','Parties & Celebrations','{"Party decorations","disposable tableware","ceremony items"}'),
('maison-et-bureau','bureau-et-papeterie','Office & Stationery','{"Office supplies","stationery","office furniture","office electronics"}'),
('electronique','telephones','Phones','{"Android smartphones","iPhone","basic phones","refurbished phones"}'),
('electronique','accessoires-telephone','Phone Accessories','{"Chargers","power banks","cables","cases","screen protectors","earphones"}'),
('electronique','tablettes-et-liseuses','Tablets & E-Readers','{"Tablets","e-readers","tablet accessories"}'),
('electronique','ordinateurs','Computers','{"Laptops","desktop computers","monitors","components","storage","accessories"}'),
('electronique','imprimantes-et-reseau','Printers & Network','{"Printers","scanners","ink","routers and Wi-Fi"}'),
('electronique','tv-et-home-cinema','TV & Home Cinema','{"Televisions","set-top boxes","soundbars","wall mounts"}'),
('electronique','audio','Audio','{"Headphones","earphones","speakers","radios"}'),
('electronique','photo-et-video','Photo & Video','{"Cameras","camcorders","lenses","tripods"}'),
('electronique','jeux-video-et-consoles','Video Games & Consoles','{"Consoles","games","controllers","gaming headsets"}'),
('electronique','objets-connectes','Smart Devices','{"Smartwatches","activity trackers","smart home"}'),
('electronique','energie','Energy','{"Solar panels","inverters","batteries","generators","voltage stabilisers"}'),
('artisanat','vannerie','Basketry','{"Baskets","trays","mats","fans"}'),
('artisanat','maroquinerie-artisanale','Handmade Leather Goods','{"Leather bags","sandals","babouches","belts"}'),
('artisanat','tissage-et-teinture','Weaving & Dyeing','{"Woven cloth","dyed bazin","wax fabrics","batik"}'),
('artisanat','bijoux-artisanaux','Handmade Jewellery','{"Beads","silver jewellery","necklaces","bracelets"}'),
('artisanat','bois-poterie-et-sculpture','Wood, Pottery & Sculpture','{"Masks","statuettes","clay water jars","wooden objects"}'),
('artisanat','art-et-tableaux','Art & Paintings','{"Reverse glass paintings","paintings","sand paintings"}'),
('artisanat','instruments-traditionnels','Traditional Instruments','{"Djembes","koras","sabars","balafons"}'),
('artisanat','couture-et-materiel','Sewing & Materials','{"Fabric by the metre","haberdashery","sewing machines","art supplies"}'),
('boutiques','toutes-les-boutiques','All Shops','{"Directory of shops run by verified accounts"}'),
('boutiques','boutiques-pres-de-chez-moi','Shops Near Me','{"Sorted by neighbourhood: Médina","Plateau","Parcelles","Pikine","Ouakam…"}'),
('boutiques','nouvelles-boutiques','New Shops','{"Shops opened less than 30 days ago"}'),
('boutiques','boutiques-a-la-une','Featured Shops','{"Promoted shops (paid placement","labelled as such)"}'),
('boutiques','par-univers','By Department','{"Fashion","beauty","home","electronics","food","crafts","sport"}'),
('supermarche','riz-et-cereales','Rice & Grains','{"Rice","millet","maize","semolina","fonio"}'),
('supermarche','epicerie-salee','Savoury Groceries','{"Oils and vinegars","tinned food","condiments","stock cubes"}'),
('supermarche','epicerie-sucree','Sweet Groceries','{"Sugar and flour","biscuits","sweets and chocolate","jams"}'),
('supermarche','petit-dejeuner','Breakfast','{"Coffee","tea","powdered milk","cereals"}'),
('supermarche','epices-et-assaisonnements','Spices & Seasonings','{"Spices","herbs","thieboudienne and yassa mixes"}'),
('supermarche','boissons','Drinks','{"Water","juices","hibiscus and ginger","hot drinks"}'),
('supermarche','produits-locaux','Local Products','{"Peanuts","baobab fruit","honey","processed local grains"}'),
('supermarche','entretien-et-menage','Cleaning & Household','{"Laundry","dishwashing","air fresheners","paper and plastic"}'),
('livres-et-loisirs','livres','Books','{"Novels","essays","children''s books","religious books","books in Wolof"}'),
('livres-et-loisirs','manuels-scolaires','Textbooks','{"Primary to higher education textbooks","past papers","dictionaries"}'),
('livres-et-loisirs','bandes-dessinees-et-mangas','Comics & Manga','{"Comics","manga","graphic novels"}'),
('livres-et-loisirs','musique-et-films','Music & Films','{"CDs","vinyl","DVDs"}'),
('livres-et-loisirs','instruments-de-musique','Musical Instruments','{"Guitars","keyboards","percussion","sound systems","DJ equipment"}'),
('livres-et-loisirs','jeux-de-societe-et-puzzles','Board Games & Puzzles','{"Board games","puzzles","card games","draughts","awalé"}'),
('livres-et-loisirs','collections','Collectibles','{"Cards","stamps","coins","antiques"}'),
('livres-et-loisirs','loisirs-creatifs','Creative Hobbies','{"Drawing","painting","sewing","beads"}'),
('sports-et-sante','football','Football','{"Shirts","boots","balls","shin pads"}'),
('sports-et-sante','fitness-et-musculation','Fitness & Strength Training','{"Dumbbells","mats","machines","resistance bands"}'),
('sports-et-sante','lutte-et-sports-de-combat','Wrestling & Combat Sports','{"Wrestling equipment","boxing","martial arts"}'),
('sports-et-sante','course-et-cyclisme','Running & Cycling','{"Running shoes","bicycles","accessories"}'),
('sports-et-sante','sports-nautiques-et-peche','Water Sports & Fishing','{"Swimming","surfing","fishing"}'),
('sports-et-sante','autres-sports','Other Sports','{"Basketball","tennis","racket sports","leisure sports"}'),
('sports-et-sante','vetements-et-accessoires-de-sport','Sportswear & Accessories','{"Tracksuits","shirts","sports bags","water bottles"}'),
('sports-et-sante','hygiene-et-soins','Hygiene & Care','{"Oral care","feminine hygiene","deodorants"}'),
('sports-et-sante','bien-etre','Wellness','{"Massage","relaxation","natural products (excluding medicines)"}'),
('voitures','vehicules-d-occasion','Used Vehicles','{"Cars","vans"}'),
('voitures','motos-et-scooters','Motorcycles & Scooters','{"Motorcycles","scooters","rider equipment"}'),
('voitures','pieces-detachees','Spare Parts','{"Engine","brakes","filters","bodywork","exhaust","batteries"}'),
('voitures','pneus-et-jantes','Tyres & Wheels','{"Tyres","wheels","hubcaps"}'),
('voitures','accessoires-interieurs','Interior Accessories','{"Seat covers","mats","organisers","air fresheners"}'),
('voitures','accessoires-exterieurs','Exterior Accessories','{"Mirrors","stickers","covers","bumpers"}'),
('voitures','electronique-embarquee','In-Car Electronics','{"Car radios","reversing cameras","GPS","chargers"}'),
('voitures','entretien-et-outils','Care & Tools','{"Oils and fluids","cleaning","tools and breakdown kits"}'),
('autres-categories','animalerie','Pets','{"Food and accessories for animals"}'),
('autres-categories','jardin-et-plein-air','Garden & Outdoors','{"Outdoor furniture","camping","barbecue"}'),
('autres-categories','materiel-professionnel','Professional Equipment','{"Industrial and scientific equipment","shop equipment"}'),
('autres-categories','services','Services','{"Made-to-measure sewing","repairs","hairdressing"}'),
('autres-categories','divers','Miscellaneous','{"Items that fit no other category"}')
) v (cat, slug, name_en, items_en) WHERE s.category_id = c.id AND c.slug = v.cat AND s.slug = v.slug;

-- Crédits Tsena IA transférés lors d'un déménagement
ALTER TABLE credit_ledger DROP CONSTRAINT credit_ledger_kind_check;
ALTER TABLE credit_ledger ADD CONSTRAINT credit_ledger_kind_check CHECK (kind IN ('grant_trial','grant_subscription','recharge','usage','adjust','move'));
