// Point d'entrée de la TUI (`pnpm tui`, ou la commande `neural-tui` une fois installée) : choisit la variante de React,
// puis charge l'application (run.tsx).
//
// React en développement inscrit des mesures de performance (`performance.measure`) à chaque rendu ; Node les garde
// toutes, et la TUI se redessine au moins chaque seconde : le tas finit par déborder après quelques heures. La variante
// de production est donc la valeur par défaut ; un NODE_ENV explicite (ex. `development`) est respecté.
// React lit NODE_ENV au chargement : l'application est importée dynamiquement, après l'affectation (une importation
// statique serait évaluée avant ce code ; le build de publication la garde dans un fichier séparé pour la même raison).
process.env.NODE_ENV ??= 'production'
await import('./run')

export {}
