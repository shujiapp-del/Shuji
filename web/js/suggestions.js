// Por qué se sugiere a alguien: gente en común o un grupo compartido.
export function suggestionReason(s) {
  if (s.invitedYou) return 'Te ha invitado';
  if (s.mutualFollows > 0) {
    const extra = s.mutualFollows - 1;
    // 2-ene: «Le sigue Noa Prieto» (como el perfil y el «Seguido por» de Instagram): el nombre va delante y cabe
    // en la columna de escritorio; antes «Noa Prieto sigue a esta per…» se cortaba justo en lo que importa.
    if (!s.sampleMutual) return s.mutualFollows === 1 ? 'Le sigue alguien que sigues' : `Le siguen ${s.mutualFollows} personas que sigues`;
    return `${s.mutualFollows === 1 ? 'Le sigue' : 'Le siguen'} ${s.sampleMutual}${extra > 0 ? ` y ${extra} más` : ''}`;
  }
  if (s.sharedGroups > 0) {
    const extra = s.sharedGroups - 1;
    return `También está en ${s.sampleGroup ?? 'un grupo tuyo'}${extra > 0 ? ` y ${extra} más` : ''}`;
  }
  // Cuenta nueva sin nada en común: las más seguidas (2-ene). Corto, como Instagram, para que no se corte al lado de «Seguir».
  if (s.popular) return 'Popular en Shuji';
  return '';
}
