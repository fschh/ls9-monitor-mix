# Mix casque LS9 - controle web par musicien

*[Read this in English](README.md)*

Chaque musicien ouvre une page web sur son telephone/tablette et regle
lui-meme son propre mix casque (niveaux d'envoi de chaque voie vers son bus
MIX dedie, + mute). Le serveur tourne sur l'ordinateur qui a le pilote
**Yamaha Network-MIDI Driver** connecte a la console, et traduit les actions
web en messages MIDI SysEx envoyes directement a la LS9.

## Aucune configuration a faire sur la console

Contrairement a une premiere version de ce projet, il n'y a **rien a
assigner** dans l'ecran MIDI SETUP de la LS9 (pas de "Control Change
Table"). Le protocole utilise ici est le format natif "Parameter Change" de
la console, dont l'adresse de chaque parametre se calcule directement a
partir du numero de bus MIX et du numero de voie - identifie par capture
MIDI reelle (merci MIDI-OX).

## Configuration des musiciens et de leurs voies

Le fichier fourni est **pre-rempli avec 6 musiciens** (`Musicien 1` a
`Musicien 6`, bus MIX 1 a 6 par defaut) et **32 voies chacun** (`Voie 1` a
`Voie 32`, deja associees au bon numero de voie console), toutes marquees
**visibles** au depart. Le but : tu n'as qu'a decocher les voies qui ne
concernent PAS chaque musicien (plus rapide que de tout cocher une par
une), et renommer celles qui restent.

Deux facons de faire, au choix :

**Interface web (recommande)** : une fois le serveur lance, ouvre
`http://localhost:8080/admin.html` (ou depuis un autre appareil du reseau,
`http://<IP-de-ce-PC>:8080/admin.html`). Pour chaque musicien :

1. Ajuste le nom, le slug et le numero de bus MIX si besoin
2. Dans la liste de ses 32 voies, decoche **Visible** pour celles qui ne
   doivent PAS apparaitre sur son telephone (les autres restent visibles
   par defaut)
3. Renomme les voies qui restent visibles (`Voie 5` -> `Grosse caisse`, etc.)
4. **Enregistrer** - applique immediatement, pas besoin de redemarrer

Tu peux aussi ajouter un musicien supplementaire (`+ Ajouter un musicien`) :
il arrive avec les memes 32 voies pre-numerotees, deja toutes visibles.

**Reglages rapides** (en haut de la page admin) : ajuste "Nombre de mix" et
"Voies par mix", puis clique sur les boutons pour completer ce qui manque.
Ces boutons n'ajoutent que ce qui n'existe pas encore - ils ne suppriment
jamais de mix ou de voie deja configuree, meme si tu baisses les chiffres
(retire les lignes en trop a la main si besoin). Teste et fonctionnel
jusqu'a 64 voies par mix.

**Couleur par voie** : chaque voie a un selecteur de couleur (pastille a
gauche de la ligne). Purement visuel, ca n'affecte rien au protocole -
juste pour reperer plus vite une voie sur le telephone du musicien (fond
colore en haut de la tranche + curseur teinte). Une palette par defaut est
appliquee automatiquement aux voies generees, modifiable a volonte.

**Edition manuelle de `config.json`** : ouvre le fichier directement.

- `midi.outputPortName` / `minSendIntervalMs` : reglages MIDI, voir plus bas
- `mixes` : un objet par musicien, avec :
  - `slug` : utilise dans l'URL (`/mix.html?mix=slug`)
  - `musicianName` : affiche en haut de sa page
  - `mixNumber` : le numero du bus MIX **reel sur la console** que tu
    utilises pour ce casque (celui que tu selectionnes en mode "Sends on
    Fader"), par exemple `5` pour MIX5.
  - `busOverride` (optionnel, rare) : force une adresse MIDI precise si
    jamais un bus particulier ne suit pas la formule standard (voir plus
    bas) - inutile dans la grande majorite des cas.
  - `channels` : une entree par voie, avec `id` (libre), `label` (nom
    affiche), `channelNumber` (le numero de la voie sur la console, 1
    pour CH1, 2 pour CH2, etc.) et `visible` (`true`/`false` - les voies
    absentes de ce champ sont considerees visibles, pour rester compatible
    avec d'anciennes configs qui n'avaient pas ce champ).

## Installation et lancement

```bash
cd ls9-monitor-mixer
npm install
npm run list-midi     # verifie que le port de la LS9 apparait bien en sortie
npm start
```

Le serveur affiche au demarrage les URLs a utiliser :

```
Local:   http://localhost:8080
Network: http://<IP-de-ce-PC>:8080
Pages musiciens:
  http://<IP-de-ce-PC>:8080/mix.html?mix=batteur     (Batteur, MIX5)
  http://<IP-de-ce-PC>:8080/mix.html?mix=guitariste  (Guitariste, MIX6)
```

Donne a chaque musicien l'URL de sa page (ou affiche `http://<IP>:8080/`
qui liste tous les mix). Tous les appareils doivent etre sur le meme reseau
local que l'ordinateur qui fait tourner le serveur.

## Fonctionnement

- Chaque tranche est un fader vertical tactile + un bouton mute.
- Tous les envois MIDI (toutes voies, tous musiciens confondus) passent par
  une **file d'attente unique et serialisee** cote serveur : un seul port
  MIDI ouvert a la fois pour tout le systeme. C'est necessaire car ouvrir
  le meme port MIDI depuis deux envois simultanes fait planter Windows
  ("error creating Windows MM MIDI output port") - deux musiciens qui
  bougent un fader au meme instant declenchaient cette erreur avant ce
  changement.
- Chaque valeur est envoyee **3 fois de suite** (a quelques ms d'ecart,
  dans la meme ouverture de port - voir `REDUNDANT_SEND_COUNT` dans
  `server.js`), pas pour se proteger d'une erreur logicielle mais d'une
  perte de paquet aleatoire et silencieuse constatee sur le transport
  reseau du driver Yamaha - une seule tentative perdait parfois 20-30%
  des messages sur une rafale de 24-32 voies (ex: le bouton "reset"), sans
  qu'on puisse le detecter ni le corriger apres coup (pas de lecture
  retour fiable depuis la console). Avec la triple redondance, teste
  fiable a 100% jusqu'a 64 voies envoyees d'un coup.
- Consequence de la file unique : `minSendIntervalMs` (40ms par defaut)
  est un debit **partage entre tout le monde**, pas par voie. Avec 1
  musicien actif, chaque mouvement est fluide. Avec plusieurs musiciens
  qui bougent des faders en meme temps, ils se partagent ce debit - plus
  il y a de monde actif simultanement, plus les mises a jour de chaque
  voie s'espacent. La valeur finale du fader arrive toujours correctement
  (les valeurs intermediaires sont lissees, pas perdues), mais le
  mouvement est moins fluide en visuel sur la console. **Pas teste avec
  plusieurs musiciens actifs simultanement** - seulement en rafale sur un
  seul mix a la fois (24, 32, puis 64 voies) - si ca devient un probleme
  reel a plusieurs musiciens, ajuster ce reglage sera la premiere piste.
- Les niveaux ne sont envoyes que si la variation depasse un seuil minimum
  (`MIN_VALUE_DELTA` dans server.js, pas expose dans `config.json` pour
  l'instant) - ca reduit le volume total de messages sans affecter le
  resultat final.
- Le mute est simule cote serveur : il memorise le dernier niveau et
  l'envoie a 0 (silence) au mute, puis le restaure au unmute - il n'y a pas
  d'adresse "mute" separee sur ce protocole pour un envoi.
- Plusieurs personnes peuvent avoir la meme page ouverte en meme temps,
  elles restent synchronisees entre elles (mais pas avec la console physique
  - voir limite ci-dessous).

## Lancer le serveur en un double-clic

Le fichier `Start Server.bat` fait `cd` dans le bon dossier et lance
`node server.js`, en gardant la fenetre ouverte pour voir les logs (et le
message d'erreur si jamais ca plante, grace au `pause` a la fin).

Pour l'avoir directement sur le Bureau : clic droit sur
`Start Server.bat` > **Envoyer vers > Bureau (creer un raccourci)**.
Tu peux renommer le raccourci comme tu veux, ca ne change rien a son
fonctionnement.

Pour l'arreter : `Ctrl+C` dans la fenetre (comme avant), ou ferme
simplement la fenetre.

## Arreter le serveur proprement

`Ctrl+C` dans le terminal ferme maintenant le serveur et libere le port
MIDI correctement (message "Serveur arrete, ports liberes." affiche).

**Si le port MIDI reste bloque malgre tout** (le prochain `npm start`
n'arrive plus a s'y connecter) :

1. Verifie dans le Gestionnaire des taches qu'aucun processus `node.exe`
   ne trainee encore en arriere-plan - sur Windows, `npm start` fait
   parfois survivre le vrai processus `node.exe` meme apres un `Ctrl+C`,
   qui ne tue que l'enveloppe `npm`. Termine-le manuellement si tu le vois.
2. Pour eviter ce probleme a la source, lance directement
   `node server.js` au lieu de `npm start` - le `Ctrl+C` cible alors le
   bon processus directement, sans intermediaire.
3. Si le port refuse toujours de s'ouvrir apres ca, un redemarrage complet
   de Windows reste la solution de dernier recours (le driver Yamaha
   Network-MIDI Driver lui-meme peut se bloquer independamment de notre
   serveur - voir la section suivante).

## Synchronisation depuis la console (optionnelle, non fiable en pratique)

Deux methodes ont ete tentees pour synchroniser les pages web quand
quelqu'un touche un fader/send directement sur la console (fichier de log
MIDI-OX, ou cable MIDI virtuel). **Aucune des deux ne s'est reveillee
fiable en usage reel**, y compris la methode fichier qu'on pensait
initialement plus solide.

Le souci constate : MIDI-OX lui-meme ne semble pas liberer le port MIDI de
la console aussi proprement que notre propre script (`server.js`) le fait.
Concretement, apres un moment d'utilisation de MIDI-OX pour cette
fonctionnalite, le port devient instable - tres probablement encore une
consequence du comportement peu fiable du driver Yamaha Network-MIDI
Driver documente ailleurs dans ce fichier (blocages apres connexion
prolongee, necessitant parfois un redemarrage complet de Windows), plutot
qu'un bug de notre code.

**Recommandation actuelle : laisser cette fonctionnalite desactivee**
(les deux champs `midioxLogPath` et `consoleListenPortName` vides dans
`config.json`/l'admin). L'appli fonctionne alors exactement comme
documente dans le reste de ce fichier, sans aucune limitation - seul
l'envoi vers la console (fiable et largement teste) est utilise.

Le detail des deux methodes tentees reste ci-dessous pour memoire, si
quelqu'un veut un jour reprendre ce chantier avec une approche differente
(par exemple, un vrai bridge ecrit dans un langage/librairie qui gere
mieux ce driver specifique que MIDI-OX ou que nos tentatives Node/Python/C#
documentees plus haut).

### Methode A - fichier de log (initialement pensee fiable, ne l'est pas)

1. Ouvre MIDI-OX, assure-toi que le port d'entree de la LS9 est actif dans
   le Monitor (comme pour les captures de reverse-engineering).
2. `Options > Logging...` (ou menu equivalent selon version) :
   - Choisis un fichier de log, par exemple
     `C:\Users\<toi>\Documents\midiox-log.txt`
   - Active le log au demarrage / mode "append" (pas "overwrite", sinon le
     fichier est vide a chaque lancement et notre watcher perd le fil)
3. Renseigne ce meme chemin dans la page `/admin.html`, champ "Fichier de
   log MIDI-OX", et enregistre.

Constat en usage reel : ne fonctionne pas de facon fiable, probablement a
cause du comportement du port cote MIDI-OX/driver Yamaha plutot que de
notre watcher de fichier lui-meme.

### Methode B - cable MIDI virtuel (egalement non fiable, en plus d'un bug confirme)

1. Installe [loopMIDI](https://www.tobias-erichsen.de/software/loopmidi.html)
   si pas deja fait, cree un port virtuel (ex: nomme-le `LS9-Bridge`).
2. Dans MIDI-OX, `Options > MIDI Devices` : selectionne la LS9 en entree
   et le port virtuel `LS9-Bridge` en sortie - MIDI-OX route alors tout ce
   qu'il recoit de la console directement vers ce port virtuel.
3. Verifie que l'option **"Pass SysEx"** est activee (menu Options ou
   Filter selon version) - sinon MIDI-OX filtre les messages SysEx et ne
   route que les messages courts.
4. Renseigne `LS9-Bridge` (ou le nom que tu as choisi) dans `/admin.html`,
   champ "port MIDI virtuel d'ecoute", et enregistre.

En plus de ne pas etre fiable comme la methode A, cette methode a un
**conflit confirme** : ouvrir un port MIDI d'entree (`easymidi.Input`)
dans le meme processus Node empeche ce meme processus d'ouvrir des ports
de sortie ensuite (erreur "error creating Windows MM MIDI output port" au
premier envoi apres activation de l'ecoute) - probablement une bizarrerie
de plus de la librairie native RtMidi/WinMM partagee entre Input et
Output. **A eviter en l'etat.**

Si les deux champs sont remplis, la methode B (port virtuel) est
prioritaire - mais encore une fois, aucune des deux n'est recommandee
actuellement.

### Limites de cette synchronisation (si jamais reprise un jour)

- Ne fonctionne que pour le **niveau d'envoi**, pas pour le mute physique
  ni d'autres parametres.
- Depend de MIDI-OX qui tourne en continu - une dependance de plus a
  gerer au demarrage.
- Non fiable en pratique pour les deux methodes (voir plus haut) - c'est
  la raison principale de ne pas l'utiliser actuellement, plus que les
  inconvenients secondaires (latence, fichier qui grossit, etc.) qui
  s'appliqueraient si la fiabilite de base etait au rendez-vous.
- Les deux champs laisses vides dans `config.json`/l'admin = fonctionnalite
  desactivee (recommande), l'appli fonctionne alors exactement comme
  documente dans le reste de ce fichier (envoi seulement, teste et fiable
  jusqu'a 64 voies grace a l'envoi redondant - voir plus haut).

## Limites connues

- Le curseur va de 0 a 127 cote interface, remis a l'echelle en 0-1023 cote
  protocole (la plage reelle observee sur la console). Pas de correspondance
  precise avec un affichage en dB.
- Pas d'authentification : n'importe qui sur le reseau local avec le lien
  peut toucher le mix.

## D'ou vient ce protocole

Format du message SysEx (18 octets), decouvert par capture MIDI-OX en
bougeant des faders reels sur la console :

```
F0 43 10 3E 12 01 00 [PARAM] 00 [BUS] 00 [CH] 00 00 00 [MSB] [LSB] F7
```

- `PARAM` = `0x33` pour le fader principal d'une voie, `0x43` pour un envoi
  vers un bus MIX (c'est celui-ci qu'on utilise)
- `BUS` = `3 x numero_du_mix + 2` pour un bus MIX **non lie** (verifie : MIX1 -> 5, MIX5 -> 17)
- `CH` = numero de voie - 1 (0-based)
- `MSB`/`LSB` = niveau sur 14 bits, plage effective 0-1023 observee

### Mixs lies (stereo link)

La formule `BUS = 3 x numero_du_mix + 2` s'applique **sans exception**,
que le bus MIX soit lie (stereo link) a un autre ou non. Confirme par
capture MIDI-OX en envoyant la voie 1 successivement sur les 16 bus MIX
(mix lies 1-2/3-4/5-6/7-8/9-10 inclus) : les 16 adresses obtenues suivent
la formule exactement, sans deviation.

Une hypothese intermediaire (adresse de paire differente pour les mixs
lies) avait ete formulee a partir d'une capture du bouton mute physique,
mais s'est revelee etre une fausse piste : cette adresse differente
n'apparait que pour ce bouton specifique, pas pour le niveau/fader. Le
champ `busOverride` reste disponible en filet de securite si jamais un cas
particulier venait a devier de la formule, mais ne devrait pas etre
necessaire en pratique.

### Mute d'un envoi

Pour un bus **non lie**, le bouton mute physique d'un envoi (en Sends on
Fader) envoie simplement le meme message que le niveau (`PARAM=0x43`),
avec la valeur a 0 pour mute et la derniere valeur pour unmute.

Pour un bus **lie** (stereo link), le bouton mute physique semble utiliser
une adresse BUS differente de celle du niveau/fader (capture sur MIX5/6 :
niveau -> BUS=0x11, bouton mute -> BUS=0x0F) - une bizarrerie propre a ce
bouton specifique, pas au niveau. Bonne nouvelle : **notre appli n'a pas
besoin de reproduire cette adresse speciale**, puisqu'elle simule deja le
mute cote serveur en envoyant simplement le niveau a 0 sur l'adresse
standard (celle du fader, confirmee fonctionner sur les 16 bus, lies ou
non) et en le restaurant au unmute. Aucun changement necessaire.

Une adresse distincte existe par ailleurs pour le mute du **canal complet**
(pas d'un envoi) : `PARAM=0x31`, meme structure d'adresse mais BUS non
utilise, valeur booleenne 0/1. Non utilisee par cette appli (qui ne mute
que des envois individuels), mais documentee ici si utile un jour.

Si tu ajoutes des bus MIX au-dela de ceux deja testes, la formule devrait
se generaliser sans souci, mais un test rapide (bouger un fader et
comparer a la formule) reste la meilleure verification.
