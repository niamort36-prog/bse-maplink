import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { CONTACT_URL } from '../ui/SocialLinks';

/**
 * Politique de confidentialité (D66) : exigée par le Play Store, publique sur
 * le site (/confidentialite). Elle décrit ce que fait réellement l'app : toute
 * évolution des données collectées doit s'y refléter.
 */
const UPDATED = '25 décembre 2026';
const UPDATED_EN = 'December 25, 2026';
const CONTACT = CONTACT_URL;

type Section = { title: string; body: string[] };

const FR: { title: string; intro: string; sections: Section[] } = {
  title: 'Politique de confidentialité',
  intro:
    "BSE MapLink est une carte tactique partagée en temps réel pour les parties d'airsoft et de milsim, éditée par Bravo Sierra Events. Cette page décrit les données que l'application (site web, apps Android et iPhone) traite, pourquoi, et combien de temps.",
  sections: [
    {
      title: 'Joueurs',
      body: [
        "Pour rejoindre une partie, aucun compte n'est demandé : seulement un pseudo, choisi librement.",
        "Pendant une partie, l'app envoie la position de l'appareil (et, si le téléphone la donne, sa direction) au serveur de la partie. Pendant la partie, elle n'est montrée qu'à votre équipe et aux organisateurs ; les adversaires ne la reçoivent pas, sauf effet de jeu prévu par l'organisateur (drone de reconnaissance, par exemple). Une fois la partie terminée, tous ses joueurs peuvent la revoir en replay : pseudos, trajets, marqueurs et dessins partagés des deux équipes ; les messages restent réservés à votre équipe.",
        "Dans les apps Android et iPhone, la position continue d'être envoyée écran verrouillé ou app en arrière-plan tant que vous êtes dans une partie. Une notification permanente (Android) ou l'indicateur de position bleu (iPhone) le signale. Le suivi s'arrête quand vous quittez la partie ou fermez l'app. Hors partie, la position sert seulement à afficher votre point sur la carte de l'appareil et n'est envoyée nulle part.",
        "Ce que vous publiez dans la partie est enregistré : messages, ordres, marqueurs, dessins, photos posées sur la carte, comptes rendus de mission (texte, photos, position, vus des seuls organisateurs), statut (blessé, mort…). Les photos ne sont visibles que par les personnes avec qui vous les partagez. La photo d'une partie, choisie par l'organisateur, n'est visible que des organisateurs.",
        "Les drones déclarés transmettent leur position et leur vidéo à votre équipe et aux organisateurs. La vidéo est relayée en direct et n'est jamais enregistrée.",
      ],
    },
    {
      title: 'Organisateurs',
      body: [
        "Le compte organisateur demande une adresse e-mail et un mot de passe (enregistré sous forme chiffrée irréversible). L'adresse sert seulement à se connecter et à recevoir, si vous le demandez, le lien de changement de mot de passe, envoyé par notre fournisseur d'e-mail.",
        "Vous pouvez supprimer votre compte à tout moment depuis la console (« Supprimer mon compte », mot de passe demandé) : le compte, vos terrains et QR de drapeaux, et les parties dont vous êtes le seul organisateur sont effacés aussitôt.",
      ],
    },
    {
      title: 'Modération',
      body: [
        "Les messages, marqueurs et pseudos passent par un filtre qui masque les insultes et termes haineux.",
        "Chaque joueur peut signaler un message, un élément de la carte ou un joueur : l'organisation de la partie reçoit le signalement (motif, extrait du contenu, auteur, auteur du signalement) et peut retirer le contenu ou le joueur. Les signalements sont effacés avec la partie.",
        "Un joueur peut aussi en bloquer un autre : ses messages et éléments ne s'affichent plus sur l'appareil. Cette liste reste sur l'appareil ; si vous acceptez les notifications, le serveur la reçoit aussi, pour ne pas vous en envoyer de sa part.",
      ],
    },
    {
      title: 'Durée de conservation',
      body: [
        "Les données d'une partie (positions, messages, objets, photos, journal) servent au replay. Elles sont effacées automatiquement à la fin de la durée de conservation choisie par l'organisateur (90 jours après la fin de la partie par défaut), ou plus tôt si l'organisateur supprime la partie. Une sortie rapide sans compte est effacée d'elle-même à son échéance (72 h au plus).",
        "Un sandbox (plan dessiné à plusieurs) ne reçoit aucune position et n'a pas de replay. Pseudos, messages, éléments et photos y sont effacés 7 jours après son ouverture, ou quelques minutes après sa fermeture. Ouvert depuis une partie, il dure autant qu'elle, puis 7 jours, et votre position continue d'aller à la partie, comme si vous y étiez. Les plans que vous gardez restent sur votre appareil, jusqu'à ce que vous les supprimiez ; un fichier exporté ne contient aucun nom d'auteur.",
        "Quand vous quittez une partie, votre accès est supprimé ; votre historique reste dans le replay de la partie.",
        "Sur l'appareil, l'app garde une copie de la partie pour fonctionner sans réseau ; elle est effacée quand vous quittez la partie. Y restent, jusqu'à ce que vous les supprimiez dans « Mes parties », le nom de vos parties et vos informations de joueur, et les replays que vous (ou un autre joueur, sur son appareil) avez choisi d'enregistrer : ces copies survivent à l'effacement de la partie par le serveur.",
      ],
    },
    {
      title: 'Ce que nous ne faisons pas',
      body: [
        "Aucune publicité, aucun outil de mesure d'audience, aucun traceur, aucune revente ni cession de données. Aucune donnée n'est utilisée à d'autres fins que le déroulement et le replay des parties.",
      ],
    },
    {
      title: 'Services utilisés',
      body: [
        "Le serveur des parties est hébergé en France par l'organisateur. L'accès public passe par Tailscale (connexion chiffrée).",
        "Les fonds de carte et l'altimétrie viennent de l'IGN (Géoplateforme) et d'OpenStreetMap, et le relief 3D des « Terrain Tiles » servies par Amazon Web Services : votre appareil leur demande directement les images de carte, ils voient donc son adresse IP, comme pour tout site de cartographie. Une carte imprimée demande aussi à l'IGN le nom de la commune au centre de chaque feuille.",
        "Le site et les mises à jour de l'app sont servis par GitHub Pages.",
        "Discord, seulement si l'organisateur relie un « Commandant IA » au salon Discord d'une équipe : ce commandant y publie les textes qu'il rédige lui-même, qui peuvent décrire la situation de l'équipe. Aucun message du chat, nom ou position de joueur n'y est recopié. Ce que vous écrivez dans ce salon est lu par le commandant, sur l'ordinateur de l'organisateur, et reste soumis aux règles de Discord.",
        "Notifications, si vous les acceptez : elles arrivent même app fermée, par le service de votre appareil (Google Firebase sur Android, Apple sur iPhone, celui de votre navigateur sur le site). Il reçoit un identifiant de l'appareil et le texte de la notification (nom de l'auteur, message ou ordre) ; sur le site, ce texte est chiffré. L'identifiant est effacé avec la partie et ne sert plus dès que vous la quittez.",
      ],
    },
    {
      title: 'Permissions des apps Android et iPhone',
      body: [
        'Position : placer le joueur sur la carte et la partager avec son équipe pendant une partie.',
        'Notifications : messages, ordres et alertes de zone, et, sur Android, la notification qui signale le suivi de position.',
        'Caméra : lire le QR code d’invitation à une partie. Aucune image n’est enregistrée.',
        'Bluetooth : relier, si vous le choisissez, un module radio Meshtastic. Il ne sert jamais à vous situer ; position et statut passent par la radio chiffrés avec la clé de votre équipe.',
        'Photos : seulement celles que vous choisissez de poser sur la carte ; sur iPhone, l’ajout à la photothèque quand vous enregistrez une photo ou un export.',
      ],
    },
    {
      title: 'Vos droits',
      body: [
        "Vous pouvez demander l'accès à vos données, leur rectification ou leur effacement (RGPD). Un joueur peut aussi quitter une partie à tout moment depuis le menu de l'app, et un organisateur peut retirer un joueur.",
        `Contact : ${CONTACT}`,
      ],
    },
  ],
};

const EN: typeof FR = {
  title: 'Privacy policy',
  intro:
    'BSE MapLink is a real-time shared tactical map for airsoft and milsim games, published by Bravo Sierra Events. This page describes the data the application (website, Android and iPhone apps) processes, why, and for how long.',
  sections: [
    {
      title: 'Players',
      body: [
        'No account is needed to join a game: only a freely chosen nickname.',
        "During a game, the app sends the device's position (and its heading, when the phone provides it) to the game's server. During the game, it is only shown to your team and the organisers; opponents do not receive it, except for game effects set up by the organiser (a reconnaissance drone, for example). Once the game has ended, all its players can watch it as a replay: nicknames, tracks, shared markers and drawings of both teams; messages remain reserved for your team.",
        'In the Android and iPhone apps, the position keeps being sent with the screen locked or the app in the background while you are in a game. A permanent notification (Android) or the blue location indicator (iPhone) shows it. Tracking stops when you leave the game or close the app. Outside a game, the position is only used to show your dot on the map on the device and is sent nowhere.',
        'What you publish in a game is recorded: messages, orders, markers, drawings, photos placed on the map, mission reports (text, photos, position, seen by organisers only), status (wounded, dead…). Photos are only visible to the people you share them with. The photo of a game, chosen by the organiser, is only visible to organisers.',
        'A sandbox (a plan drawn together) receives no position and has no replay. Nicknames, messages, items and photos in it are erased 7 days after it is opened, or a few minutes after it is closed. Opened from a game, it lasts as long as the game, then 7 days, and your position keeps going to the game as if you were in it. Plans you keep stay on your device until you delete them; an exported file contains no author name.',
        'Declared drones send their position and video to your team and the organisers. The video is relayed live and never recorded.',
      ],
    },
    {
      title: 'Organisers',
      body: [
        'An organiser account requires an email address and a password (stored irreversibly hashed). The address is only used to sign in and, if you ask for it, to receive the password reset link, sent through our email provider.',
        'You can delete your account at any time from the console ("Delete my account", password required): the account, your terrains and flag QR codes, and the games where you are the only organiser are deleted immediately.',
      ],
    },
    {
      title: 'Moderation',
      body: [
        'Messages, markers and nicknames go through a filter that masks insults and hate terms.',
        'Any player can report a message, a map item or a player: the game organisers receive the report (reason, excerpt of the content, author, reporter) and can remove the content or the player. Reports are deleted with the game.',
        "A player can also block another: their messages and items no longer show on the device. This list stays on the device; if you allow notifications, the server receives it too, so that none come from that player.",
      ],
    },
    {
      title: 'Retention',
      body: [
        "A game's data (positions, messages, objects, photos, log) is used for the replay. It is deleted automatically at the end of the retention period chosen by the organiser (90 days after the game ends by default), or earlier if the organiser deletes the game. A quick game without an account deletes itself when it expires (72 hours at most).",
        "When you leave a game, your access is removed; your history stays in the game's replay.",
        'On the device, the app keeps a copy of the game to work offline; it is deleted when you leave the game. What stays, until you delete it in “My games”: the names of your games and your player details, and the replays that you (or another player, on their own device) chose to save; those copies outlive the deletion of the game by the server.',
      ],
    },
    {
      title: 'What we do not do',
      body: ['No advertising, no analytics, no trackers, no sale or transfer of data. Data is used for nothing but running and replaying games.'],
    },
    {
      title: 'Services used',
      body: [
        "The game server is hosted in France by the organiser. Public access goes through Tailscale (encrypted connection).",
        'Base maps and elevation come from IGN (Géoplateforme) and OpenStreetMap, and the 3D terrain from the “Terrain Tiles” served by Amazon Web Services: your device requests map images from them directly, so they see its IP address, as with any mapping site. Printing a map also asks IGN for the name of the town at the centre of each sheet.',
        'The website and app updates are served by GitHub Pages.',
        "Discord, only if the organiser links an “AI commander” to a team's Discord channel: that commander posts the texts it writes itself, which may describe the team's situation. No chat message, player name or player position is copied there. What you write in that channel is read by the commander, on the organiser's computer, and remains subject to Discord's own rules.",
        "Notifications, if you allow them: they arrive even with the app closed, through your device's service (Google Firebase on Android, Apple on iPhone, your browser's on the website). It receives a device identifier and the notification text (author's name, message or order); on the website this text is encrypted. The identifier is deleted with the game and is no longer used once you leave it.",
      ],
    },
    {
      title: 'Android and iPhone app permissions',
      body: [
        'Location: place the player on the map and share it with their team during a game.',
        'Notifications: messages, orders and zone alerts, and, on Android, the notification showing that position tracking is on.',
        'Camera: read the QR code inviting you to a game. No image is stored.',
        'Bluetooth: link, if you choose to, a Meshtastic radio. It is never used to locate you; position and status go over the radio encrypted with your team key.',
        'Photos: only those you choose to place on the map; on iPhone, adding to the photo library when you save a photo or an export.',
      ],
    },
    {
      title: 'Your rights',
      body: [
        'You can ask to access, correct or delete your data (GDPR). A player can also leave a game at any time from the app menu, and an organiser can remove a player.',
        `Contact: ${CONTACT}`,
      ],
    },
  ],
};

export function PrivacyPage() {
  const { t, i18n } = useTranslation();
  const en = i18n.language.startsWith('en');
  const doc = en ? EN : FR;
  return (
    <main className="page privacy-page">
      <Link to="/" className="btn">
        ← {t('common.back')}
      </Link>
      <h1>{doc.title}</h1>
      <p className="hint">{en ? `Last updated: ${UPDATED_EN}` : `Dernière mise à jour : ${UPDATED}`}</p>
      <p>{doc.intro}</p>
      {doc.sections.map((s) => (
        <section key={s.title}>
          <h2>{s.title}</h2>
          {s.body.map((p) => (
            <p key={p}>{p}</p>
          ))}
        </section>
      ))}
    </main>
  );
}
