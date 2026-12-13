# Gestion Financière Pro

## Envoi des codes de vérification WhatsApp

L'application peut être publiée sur Netlify (ou Vercel) : le site reste statique et une fonction serveur transmet les demandes à WhatsApp Cloud API. Un hébergement de fichiers statiques seul ne peut pas envoyer ces messages.
Pour l'exécution locale, utilisez Node.js 20.6 ou plus récent.

1. Dans Meta for Developers, configurez WhatsApp Cloud API, ajoutez votre numéro d'envoi et créez un modèle **Authentication** approuvé en français nommé `verification_code`, avec un bouton OTP « Copy code ».
2. Connectez le dépôt GitHub à Netlify et utilisez `npm run build` comme commande de build, `dist` comme dossier publié et `netlify/functions` comme dossier de fonctions. Le fichier `netlify.toml` contient déjà ces paramètres.
3. Dans les variables d'environnement Netlify, renseignez `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_TEMPLATE_NAME`, `WHATSAPP_TEMPLATE_LANGUAGE`, `WHATSAPP_GRAPH_API_VERSION` et `OTP_SECRET`. Ne publiez jamais les valeurs secrètes. La configuration Vercel utilise les mêmes variables si vous conservez l'ancien hébergement.
4. Pour tester localement, copiez `.env.example` vers `.env`, renseignez les valeurs Meta et lancez `npm start`. La page sera disponible sur `http://localhost:3000`.

Le numéro du destinataire doit inclure son indicatif international, par exemple `+226...`. Le code expire après cinq minutes. Le serveur applique des limites d'envoi et de tentatives de vérification.

Pour exécuter les tests : `npm test`.
