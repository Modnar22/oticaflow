/* Usuários. Demo: perfis locais com "ativar perfil". Servidor: equipe com senha e nível de acesso (só admin). */
import { $, esc } from '../core/dom.js';
import { userInitials } from '../core/format.js';
import { api } from '../data/api.js';
import { isServer, state } from '../data/state.js';
import { ACCESS_LABELS } from '../domain/catalog.js';
import { currentUser, isAdmin } from '../domain/session.js';
import { isModalOpen, openModal } from '../ui/modal.js';
import { toast, toastError } from '../ui/toast.js';
import { renderAll } from './render.js';
import { renderSettings } from './settings.js';
import { applyBrand, applyUser } from './shell.js';

let editingUserId = null;

function userBadge(u) {
  if (isServer()) return `<span class="badge ${u.access === 'admin' ? 'badge-purple' : 'badge-neutral'}">${esc(ACCESS_LABELS[u.access] || 'Usuário')}</span>${u.id === state.currentUserId ? '<span class="badge badge-success">Você</span>' : ''}`;
  return u.id === state.currentUserId ? '<span class="badge badge-success">Ativo</span>' : '';
}
function renderUsers() {
  const list = $('#usersList');
  if (!list) return;
  list.innerHTML = state.users.map((u) => `<button type="button" class="user-row ${u.id === editingUserId ? 'editing' : ''} ${u.id === state.currentUserId ? 'active' : ''}" data-user="${esc(u.id)}">
    <span class="avatar avatar-blue">${esc(userInitials(u.name))}</span>
    <span><strong>${esc(u.name)}</strong><small>${esc(u.role || 'Usuário')} • ${esc(u.unit || '—')}</small></span>
    <span class="user-badges">${userBadge(u)}</span>
  </button>`).join('');
  const count = $('#usersCount'); if (count) count.textContent = `${state.users.length} usuário${state.users.length === 1 ? '' : 's'}`;
  const canEdit = isAdmin();
  const activate = $('#activateUser');
  const canActivate = !isServer() && !!editingUserId && editingUserId !== state.currentUserId;
  activate.style.display = canActivate ? '' : 'none';
  const u = state.users.find((x) => x.id === editingUserId);
  activate.innerHTML = `<svg class="icon"><use href="#i-check-circle"></use></svg> Ativar ${esc(u ? u.name.split(' ')[0] : 'perfil')}`;
  const canDelete = !!editingUserId && canEdit && !(isServer() && editingUserId === state.currentUserId);
  $('#deleteUser').style.display = canDelete ? '' : 'none';
  $('#saveUser').style.display = canEdit ? '' : 'none';
  $('#addUserBtn').style.display = canEdit ? '' : 'none';
  $('#saveUser').innerHTML = `<svg class="icon"><use href="#i-check"></use></svg> ${editingUserId ? 'Salvar alterações' : 'Criar usuário'}`;
}
function syncServerFields(u) {
  const f = $('#userForm');
  const editingSelf = isServer() && u && u.id === state.currentUserId;
  f.password.value = '';
  f.password.required = isServer() && !u;
  f.password.placeholder = u ? 'Deixe em branco para manter' : 'Mínimo de 8 caracteres';
  f.access.value = u?.access || 'atendente';
  f.access.disabled = editingSelf;   // o servidor não deixa o admin rebaixar a si mesmo
  [...f.elements].forEach((el) => { if (el.name !== 'access') el.disabled = !isAdmin(); });
  const note = $('#userFormNote');
  note.hidden = !isServer();
  note.textContent = !isAdmin()
    ? 'Somente administradores alteram usuários e acessos. Peça a um administrador se precisar mudar seus dados.'
    : 'Cada pessoa entra com o próprio e-mail e senha. Administrador gerencia usuários e integrações; gerente altera marca e limite.';
}
export function openUserModal(id) {
  editingUserId = id || state.currentUserId;
  const u = state.users.find((x) => x.id === editingUserId) || state.users[0];
  const f = $('#userForm');
  f.name.value = u?.name || '';
  f.role.value = u?.role || '';
  f.unit.value = u?.unit || '';
  f.email.value = u?.email || '';
  syncServerFields(u);
  $('#userFormTitle').textContent = u ? (u.id === state.currentUserId ? (isServer() ? 'Minha conta' : 'Editar usuário (perfil ativo)') : 'Editar usuário') : 'Novo usuário';
  $('#userModalSub').textContent = isServer()
    ? (isAdmin() ? 'Cadastre a equipe com senha e nível de acesso.' : 'Seus dados de acesso.')
    : 'Cadastre usuários, defina cargos e alterne o perfil ativo.';
  renderUsers();
  if (!isModalOpen('userModal')) openModal('userModal');
}
function startNewUser() {
  editingUserId = null;
  const f = $('#userForm'); f.reset();
  syncServerFields(null);
  $('#userFormTitle').textContent = 'Novo usuário';
  renderUsers();
  f.name.focus();
}

function formData() {
  const f = $('#userForm');
  const data = { name: f.name.value.trim(), role: f.role.value.trim(), unit: f.unit.value.trim(), email: f.email.value.trim() };
  if (isServer()) {
    if (f.password.value) data.password = f.password.value;
    if (!f.access.disabled) data.access = f.access.value;
  }
  return data;
}
function validate(data) {
  if (!data.name || !data.unit) return 'Informe nome e unidade';
  if (!isServer()) return '';
  if (!data.email) return 'Informe o e-mail (usado para entrar)';
  if (!editingUserId && !data.password) return 'Defina uma senha para o novo usuário';
  if (data.password && data.password.length < 8) return 'A senha deve ter pelo menos 8 caracteres';
  return '';
}
async function saveUserFromForm() {
  const data = formData();
  const problem = validate(data);
  if (problem) { toast(problem, 'error'); return; }
  if (editingUserId) {
    try { await api.users.update(editingUserId, data); } catch (err) { toastError(err); return; }
    applyUser(); renderUsers(); syncServerFields(state.users.find((x) => x.id === editingUserId));
    toast('Usuário atualizado');
    return;
  }
  // Criar usuário NÃO troca o perfil ativo: a ativação é explícita (demo) ou por login (servidor).
  let u;
  try { u = await api.users.create(data); } catch (err) { toastError(err); return; }
  editingUserId = u.id;
  renderUsers(); syncServerFields(u);
  $('#userFormTitle').textContent = 'Editar usuário';
  if (isServer()) toast(`${u.name} criado(a). Ele(a) entra com o e-mail ${u.email} e a senha definida.`);
  else toast(`${u.name} criado(a). O perfil ativo continua o mesmo.`, 'success', { label: 'Ativar agora', onClick: () => activateUser(u.id) });
}
async function activateUser(id) {
  if (!id || !state.users.some((u) => u.id === id)) return;
  try { await api.users.activate(id); } catch (err) { toastError(err); return; }
  editingUserId = id;
  applyUser(); applyBrand(); renderSettings(); renderUsers(); renderAll();
  toast(`Perfil ativo: ${currentUser().name}`);
}
async function deleteSelectedUser() {
  if (!isServer() && state.users.length <= 1) { toast('Não é possível excluir o único usuário', 'error'); return; }
  const u = state.users.find((x) => x.id === editingUserId);
  if (!u || !window.confirm(`Excluir o usuário "${u.name}"?${isServer() ? '' : ' Os registros dele deixam de ser exibidos.'}`)) return;
  try { await api.users.remove(u.id); } catch (err) { toastError(err); return; }
  editingUserId = state.currentUserId;
  applyUser(); applyBrand(); renderSettings(); renderAll(); openUserModal(editingUserId);
  toast('Usuário excluído', 'info');
}

export function bindUsers() {
  $('#addUserBtn').addEventListener('click', startNewUser);
  $('#usersList').addEventListener('click', (e) => {
    const row = e.target.closest('[data-user]');
    if (row) openUserModal(row.dataset.user);
  });
  $('#saveUser').addEventListener('click', saveUserFromForm);
  $('#deleteUser').addEventListener('click', deleteSelectedUser);
  $('#activateUser').addEventListener('click', () => activateUser(editingUserId));
  $('#userForm').addEventListener('submit', (e) => { e.preventDefault(); saveUserFromForm(); });
}
