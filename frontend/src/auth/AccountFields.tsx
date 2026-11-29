import type { SessionUser } from './contracts';

const roles = { ADMIN: 'Administrador', OPERATOR: 'Operador', VIEWER: 'Visualizador' };

export function AccountFields({ user }: { user: SessionUser }) {
  return <dl>
    <dt>Nome</dt><dd>{user.name}</dd>
    <dt>Email</dt><dd>{user.email}</dd>
    <dt>Perfil de acesso</dt><dd>{roles[user.role]}</dd>
  </dl>;
}
