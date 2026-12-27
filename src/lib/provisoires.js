// Boutiques provisoires : elles montrent le marché avant l'ouverture. Vendeurs et annonces sont fictifs, signalés partout,
// et ne reçoivent ni commande ni message. Leurs comptes n'ont pas de numéro : personne ne peut s'y connecter.
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { slugify } from './text.js';

const SHORT = 'Article provisoire, pour montrer le marché avant l’ouverture.';

// [prénom, nom, boutique, type, catégorie, description, commune, quartier, adresse, lat, lng, horaires, bannière, couleur, modèle, zones, annonces]
// Annonce : [catégorie, sous-catégorie, titre, prix, état, photo, caractéristiques, prix réduit]
export const BOUTIQUES = [
  ['Aïda', 'Exemple', 'Couture Du Plateau', 'fixed', 'femmes', 'Robes, boubous et retouches, taillés sur place.', 'Plateau', 'Plateau', 'Avenue Georges Pompidou', 14.6697, -17.4380, 'Lundi au samedi, 9 h – 19 h', 'tailor_sewing', '#8C2F5B', 'magazine',
    [['Plateau, Médina', 1000, 'Le jour même'], ['Reste de Dakar', 2000, '24 h']], [
    ['femmes', 'Tenues Traditionnelles', 'Robe imprimée, coupe droite', 22000, 'new', 'print_dress', { taille: 'M', matiere: 'Wax', couleur: 'Multicolore' }, 17500],
    ['femmes', 'Vêtements', 'Longue robe blanche de cérémonie', 38000, 'new', 'white_dress', { taille: 'L', matiere: 'Coton', couleur: 'Blanc' }],
    ['femmes', 'Accessoires', 'Colliers de perles, le lot de deux', 9000, 'new', 'beads_models', { couleur: 'Multicolore' }]]],
  ['Modou', 'Exemple', 'Allure Homme', 'online', 'hommes', 'Chemises, tenues brodées et montres, livrées chez vous.', 'Sacré-Cœur', 'Sacré-Cœur', null, 14.7167, -17.4640, 'Tous les jours, 9 h – 21 h', 'chemises', '#1B2A6B', 'catalogue',
    [['Dakar', 1500, '24 h'], ['Pikine, Guédiawaye', 2500, '48 h']], [
    ['hommes', 'Vêtements', 'Chemise en coton, manches longues', 12000, 'new', 'chemises2', { taille: 'L', matiere: 'Coton', couleur: 'Blanc' }, 9500],
    ['hommes', 'Tenues Traditionnelles', 'Tunique brodée et bonnet', 27500, 'new', 'kaftan2', { taille: 'XL', matiere: 'Bazin', couleur: 'Bleu' }],
    ['hommes', 'Accessoires', 'Montre à bracelet en cuir', 18000, 'like_new', 'montre', { matiere: 'Cuir', couleur: 'Noir' }]]],
  ['Khady', 'Exemple', 'Petits Pas', 'individual', 'enfants', 'Vêtements et jouets de mes enfants, propres et en bon état.', 'Mermoz', 'Mermoz', null, 14.7075, -17.4745, 'Le week-end', 'kids_clothes', '#7A4A1E', 'vitrine', [], [
    ['enfants', 'Jeux & Jouets', 'Ours en peluche', 4000, 'good', 'ours', { age: '1 À 3 Ans' }],
    ['enfants', 'Vêtements Filles', 'Lot de vêtements, 2 à 4 ans', 10000, 'good', 'baby_shelf', { age: '1 À 3 Ans', matiere: 'Coton' }],
    ['enfants', 'Jeux & Jouets', 'Peluche au crochet', 6500, 'like_new', 'jouets', { age: '0 À 12 Mois' }]]],
  ['Cheikh', 'Exemple', 'Maison De La Médina', 'fixed', 'maison-et-bureau', 'Meubles, cuisine et décoration pour la maison.', 'Médina', 'Médina', 'Avenue Blaise Diagne', 14.6845, -17.4500, 'Lundi au samedi, 9 h – 18 h 30', 'living_room2', '#0E6A70', 'vitrine',
    [['Dakar', 5000, '48 h'], ['Rufisque, Keur Massar', 9000, '72 h']], [
    ['maison-et-bureau', 'Meubles', 'Table à manger et chaise en bois', 95000, 'new', 'table2', { piece: 'Salon', matiere: 'Bois' }],
    ['maison-et-bureau', 'Cuisine & Arts De La Table', 'Lot de casseroles en inox', 24000, 'new', 'casseroles', { piece: 'Cuisine', matiere: 'Métal' }, 19500],
    ['maison-et-bureau', 'Meubles', 'Canapé bleu trois places', 165000, 'like_new', 'living_room', { piece: 'Salon', matiere: 'Tissu', couleur: 'Bleu' }]]],
  ['Pape', 'Exemple', 'Point Mobile', 'fixed', 'electronique', 'Téléphones, casques et ordinateurs, essayés devant vous.', 'Point E', 'Point E', 'Boulevard De L’Est', 14.6950, -17.4615, 'Lundi au samedi, 10 h – 20 h', 'phone_people', '#2B2B2F', 'catalogue',
    [['Dakar', 1500, 'Le jour même']], [
    ['electronique', 'Téléphones', 'Smartphone 128 Go, noir', 95000, 'like_new', 'phone_dark', { memoire: '128 Go', garantie: 'Oui' }, 85000],
    ['electronique', 'Audio', 'Casque sans fil', 28000, 'new', 'casque', { garantie: 'Oui' }],
    ['electronique', 'Ordinateurs', 'Ordinateur portable 14 pouces', 320000, 'like_new', 'ordinateur', { memoire: '256 Go', garantie: 'Oui' }]]],
  ['Coumba', 'Exemple', 'Mains De Ngor', 'fixed', 'artisanat', 'Vannerie, bijoux et cuir, faits à la main.', 'Ngor', 'Ngor', 'Village De Ngor', 14.7480, -17.5120, 'Tous les jours, 10 h – 18 h', 'baskets_angola', '#7A4A1E', 'magazine',
    [['Dakar', 2000, '24 h']], [
    ['artisanat', 'Vannerie', 'Paniers à couvercle, le lot de trois', 21000, 'new', 'baskets_stack', { matiere: 'Fibre Végétale' }],
    ['artisanat', 'Bijoux Artisanaux', 'Bracelets en perles', 3000, 'new', 'beads_bracelets', { matiere: 'Perles', couleur: 'Multicolore' }],
    ['artisanat', 'Vannerie', 'Panier tressé rouge et or', 11000, 'new', 'baskets_red', { matiere: 'Fibre Végétale', couleur: 'Rouge' }, 8500]]],
  ['Assane', 'Exemple', 'Épicerie Des Parcelles', 'fixed', 'supermarche', 'Riz, épices et boissons locales, au détail ou en gros.', 'Parcelles Assainies', 'Parcelles Assainies', 'Unité 17', 14.7585, -17.4330, 'Tous les jours, 8 h – 22 h', 'supermarket', '#0E6A70', 'catalogue',
    [['Parcelles Assainies', 500, '2 h'], ['Reste de Dakar', 1500, 'Le jour même']], [
    ['supermarche', 'Riz & Céréales', 'Riz et légumes secs, le sachet de 1 kg', 900, 'new', 'riz2', { poids: '1 À 5 kg', origine: 'Local' }],
    ['supermarche', 'Boissons', 'Jus de bissap, la bouteille de 1 litre', 1500, 'new', 'jus', { poids: '1 À 5 kg', origine: 'Local' }],
    ['supermarche', 'Épices & Assaisonnements', 'Épices en poudre, le sachet de 100 g', 600, 'new', 'spices_market', { poids: 'Moins De 1 kg', origine: 'Local' }]]],
  ['Awa', 'Exemple', 'Livres De Fann', 'online', 'livres-et-loisirs', 'Livres, jeux et instruments de musique d’occasion.', 'Fann', 'Fann', null, 14.6905, -17.4705, 'Lundi au vendredi, 9 h – 18 h', 'books_stack', '#1B2A6B', 'vitrine',
    [['Dakar', 1000, '24 h']], [
    ['livres-et-loisirs', 'Livres', 'Lot de dix livres', 12000, 'good', 'books_stack', { langue: 'Français' }],
    ['livres-et-loisirs', 'Jeux De Société & Puzzles', 'Jeu d’échecs en bois', 14000, 'like_new', 'echecs', {}, 11000],
    ['livres-et-loisirs', 'Instruments De Musique', 'Guitare classique', 45000, 'good', 'guitare', {}]]],
  ['Ousmane', 'Exemple', 'Sport Ouakam', 'online', 'sports-et-sante', 'Ballons, chaussures et haltères, conseils compris.', 'Ouakam', 'Ouakam', null, 14.7245, -17.4895, 'Tous les jours, 9 h – 20 h', 'football', '#2B2B2F', 'catalogue',
    [['Dakar', 1500, '24 h']], [
    ['sports-et-sante', 'Football', 'Ballon de football, taille 5', 8000, 'new', 'football', { taille: 'Taille 5' }],
    ['sports-et-sante', 'Fitness & Musculation', 'Paire d’haltères', 19000, 'like_new', 'halteres', {}],
    ['sports-et-sante', 'Course & Cyclisme', 'Chaussures de course blanches', 23000, 'new', 'baskets_b', { taille: '42', couleur: 'Blanc' }, 18500]]],
  ['Ndèye', 'Exemple', 'Auto Yoff', 'individual', 'voitures', 'Ma voiture et quelques pièces, visibles sur rendez-vous.', 'Yoff', 'Yoff', null, 14.7570, -17.4680, 'Sur rendez-vous', 'cars_parked', '#1B2A6B', 'vitrine', [], [
    ['voitures', 'Véhicules D’Occasion', 'Berline grise, boîte manuelle', 5200000, 'good', 'berline', { annee: '2015 À 2019', carburant: 'Essence', boite: 'Manuelle' }],
    ['voitures', 'Pneus & Jantes', 'Pneus toutes saisons, l’unité', 32000, 'new', 'pneus', {}],
    ['voitures', 'Entretien & Outils', 'Coffret de clés et douilles', 26000, 'like_new', 'outils', {}, 21000]]],
  ['Ibou', 'Exemple', 'Jardin De Rufisque', 'individual', 'autres-categories', 'Plantes, pots et outils de jardin.', 'Rufisque', 'Rufisque', null, 14.7160, -17.2730, 'Le samedi', 'plante2', '#7A4A1E', 'vitrine', [], [
    ['autres-categories', 'Jardin & Plein Air', 'Outils de jardin, le lot de trois', 7000, 'good', 'plante2', {}],
    ['autres-categories', 'Divers', 'Vélo de ville', 48000, 'good', 'velo2', { couleur: 'Noir' }]]],
  ['Mariama', 'Exemple', 'Beauté Liberté', 'online', 'femmes', 'Crèmes et soins du visage, préparés en petites quantités.', 'Liberté', 'Liberté', null, 14.7225, -17.4580, 'Lundi au samedi, 9 h – 19 h', 'cream_yellow', '#8C2F5B', 'magazine',
    [['Dakar', 1000, '24 h'], ['Thiès', 3000, '48 h']], [
    ['femmes', 'Beauté', 'Crème pour le visage, 50 ml', 6500, 'new', 'cream_gold', { origine: 'Local' }],
    ['femmes', 'Beauté', 'Baume au karité, 100 g', 4000, 'new', 'cream_jar', { origine: 'Local' }, 3000],
    ['femmes', 'Beauté', 'Bougie parfumée dans son panier', 7500, 'new', 'cream_basket', {}]]],
];

/** Supprime les boutiques provisoires d'un pays, leurs comptes et leurs annonces. Les vrais comptes ne sont jamais touchés. */
export async function supprimerProvisoires(t, pays = 'SN') {
  const rows = await t.many('DELETE FROM users u USING shops s WHERE s.owner_id = u.id AND s.provisional AND s.country = $1 RETURNING u.id', [pays]);
  return rows.length;
}

/** Crée les boutiques provisoires de Dakar. Relancée, elle repart de zéro : rien n'est créé en double. */
export async function creerProvisoires(t) {
  await supprimerProvisoires(t);
  // Mot de passe au hasard, jamais affiché ni gardé
  const hash = await bcrypt.hash(crypto.randomBytes(32).toString('hex'), 10);
  let annonces = 0;
  for (const [i, [first, last, name, kind, cat, desc, commune, quarter, address, lat, lng, hours, banner, color, template, zones, items]] of BOUTIQUES.entries()) {
    const u = await t.one(
      `INSERT INTO users (first_name, last_name, phone, password_hash, quarter, city, country, verification_status, consent_at)
       VALUES ($1,$2,$3,$4,$5,'Dakar','SN','verified',now()) RETURNING id`, [first, last, `provisoire-${i + 1}`, hash, quarter]);
    let slug = slugify(name);
    if (await t.one(`SELECT 1 FROM shops WHERE country = 'SN' AND slug = $1`, [slug])) slug += '-provisoire';
    const modes = kind === 'fixed' ? ['pickup', 'delivery'] : kind === 'online' ? ['delivery', 'hand'] : ['hand'];
    const s = await t.one(
      `INSERT INTO shops (owner_id, slug, name, description, quarter, city, universe, banner, kind, provisional, region, commune, address, lat, lng, hours, theme, delivery_zones, delivery_modes)
       VALUES ($1,$2,$3,$4,$5,'Dakar',(SELECT id FROM categories WHERE slug = $6),$7,$8,true,'Dakar',$9,$10,$11,$12,$13,$14,$15,$16) RETURNING id`,
      [u.id, slug, name, desc, quarter, cat, `/photos/${banner}.webp`, kind, commune, address, lat, lng, hours, { color, template },
        JSON.stringify(zones.map(([zone, price, delay]) => ({ zone, price, delay }))), modes]);
    await t.query(`INSERT INTO subscriptions (shop_id, kind, amount_fcfa, starts_at, ends_at) VALUES ($1,'trial',0,now(), now() + interval '1 year')`, [s.id]);
    for (const [k, [c, sub, title, price, condition, photo, attributes, promo]] of items.entries()) {
      const l = await t.one(
        `INSERT INTO listings (shop_id, subcategory_id, title, description, price_fcfa, condition, stock, delivery, attributes, created_at)
         SELECT $1, s.id, $2, $3, $4, $5, 3, $6, $7, now() - make_interval(hours => $8) FROM subcategories s JOIN categories c ON c.id = s.category_id
         WHERE c.slug = $9 AND s.slug = $10 RETURNING id`, [s.id, title, `${title}. ${SHORT}`, price, condition, modes, attributes, k * 12 + i, c, slugify(sub)]);
      if (!l) throw new Error(`Sous-catégorie inconnue : ${c}, ${sub}`);
      await t.query('INSERT INTO listing_photos (listing_id, url, position) VALUES ($1,$2,0)', [l.id, `/photos/${photo}.webp`]);
      if (promo) {
        await t.query(
          `INSERT INTO promotions (shop_id, listing_id, kind, days, promo_price_fcfa, status, starts_at, ends_at) VALUES ($1,$2,'campaign',60,$3,'active',now(), now() + interval '90 days')`,
          [s.id, l.id, promo]);
      }
      annonces++;
    }
  }
  return { boutiques: BOUTIQUES.length, annonces };
}
