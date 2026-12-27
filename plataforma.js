const $ = id => document.getElementById(id);
function el(tag, props = {}, ...hijos) {
  const n = Object.assign(document.createElement(tag), props);
  n.append(...hijos.flat()); return n;
}
const db = window.supabase ? window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY) : null;
const PESTANAS = ['Malla', 'Notas', 'Recomendados', 'Buscacursos'];
let estado, usuario = null, activa = 'Malla', temporizador, cola = Promise.resolve();

const vacio = () => ({ aprobados: [], ramos: [] });
const leerLocal = (k, def) => { try { return JSON.parse(localStorage.getItem(k)) || def; } catch { return def; } };
const avisar = t => { $('estado').textContent = t; };

function guardar() {
  if (!usuario) {
    try { localStorage.setItem('plataforma', JSON.stringify(estado)); avisar('Guardado en este navegador'); }
    catch { avisar('No se pudo guardar'); }
    return;
  }
  avisar('Guardando…');
  clearTimeout(temporizador);
  const id = usuario.id, copia = structuredClone(estado);
  temporizador = setTimeout(() => {
    cola = cola.then(async () => {
      const { error } = await db.from('datos_usuario').upsert({ user_id: id, contenido: copia });
      avisar(error ? 'No se pudo guardar. Revisa tu conexión' : 'Guardado');
    });
  }, 500);
}
function cambiar() { guardar(); dibujar(); }

function abrir() {
  $('acceso').hidden = true; $('salir').hidden = false;
  $('nav').replaceChildren(...PESTANAS.map(p => el('button', { textContent: p, onclick: () => { activa = p; dibujar(); } })));
  dibujar();
}

function faltantes(c) {
  const creditos = cursosDB.filter(x => estado.aprobados.includes(x.id)).reduce((s, x) => s + x.creditos, 0);
  return c.prerequisitos.filter(p => p.startsWith('CREDITOS_') ? creditos < +p.split('_')[1] : !estado.aprobados.includes(p))
    .map(p => p.startsWith('CREDITOS_') ? p.split('_')[1] + ' créditos' : p);
}

function vistaMalla() {
  const total = cursosDB.filter(c => estado.aprobados.includes(c.id)).reduce((s, c) => s + c.creditos, 0);
  const columnas = [...new Set(cursosDB.map(c => c.semestre))].map(s => el('div', { className: 'col' },
    el('strong', { textContent: 'Semestre ' + s }),
    cursosDB.filter(c => c.semestre === s).map(c => {
      const ok = estado.aprobados.includes(c.id), f = faltantes(c);
      return el('button', {
        className: 'ramo ' + (ok ? 'aprobado' : f.length ? 'bloqueado' : 'disponible'),
        onclick: () => {
          if (!ok && f.length && !confirm('Falta: ' + f.join(', ') + '. ¿Marcarlo igual como aprobado?')) return;
          estado.aprobados = ok ? estado.aprobados.filter(x => x !== c.id) : [...estado.aprobados, c.id];
          cambiar();
        }
      }, c.nombre, el('small', { textContent: `${c.id}, ${c.creditos} créditos. ${ok ? 'Aprobado' : f.length ? 'Requiere ' + f.join(', ') : 'Disponible'}` }));
    })));
  return [el('h1', { textContent: `Malla: ${total} créditos aprobados` }), el('div', { className: 'malla' }, columnas)];
}

const numero = v => v.trim() === '' ? null : Number(v.replace(',', '.'));
const fmt = (x, d = 1) => x.toFixed(d).replace('.', ',');

function calcular(r) {
  const total = r.evals.reduce((s, e) => s + (e.p || 0), 0);
  if (Math.abs(total - 100) > 0.01) return { texto: `Las ponderaciones suman ${total}%. Deben sumar 100%.` };
  const con = r.evals.filter(e => e.nota != null);
  const puntos = con.reduce((s, e) => s + e.nota * e.p / 100, 0);
  const peso = con.reduce((s, e) => s + e.p, 0);
  const umbral = r.aprox ? r.min - 0.05 : r.min;
  if (100 - peso < 0.01) {
    const ok = puntos >= umbral - 1e-9;
    const final = r.aprox ? fmt(Math.round(puntos * 10 + 1e-7) / 10) : fmt(puntos, 2);
    return { ok, texto: `${ok ? 'Aprobado' : 'Reprobado'} con ${final}` };
  }
  const nec = Math.ceil((umbral - puntos) / ((100 - peso) / 100) * 10 - 1e-7) / 10;
  const actual = peso ? `Promedio actual ${fmt(puntos / peso * 100, 2)}. ` : 'Sin notas. ';
  return { texto: actual + (nec > 7 ? 'Ya no alcanzas la nota de aprobación.' : nec <= 1 ? 'Ya tienes asegurada la aprobación.' : `Necesitas un ${fmt(nec)} en lo que falta.`) };
}

function campo(etiqueta, valor, alCambiar, extra = {}) {
  const i = el('input', { value: valor ?? '', onchange: () => alCambiar(i), ...extra });
  return el('label', { className: extra.inputMode ? '' : 'nombre' }, etiqueta, i);
}
function campoNumero(etiqueta, valor, min, max, poner, alCambiar) {
  return campo(etiqueta, valor, i => {
    const n = numero(i.value);
    if (n !== null && !(n >= min && n <= max)) { i.setCustomValidity(`Usa un valor entre ${min} y ${max}`); i.reportValidity(); return; }
    poner(n); alCambiar();
  }, { inputMode: 'decimal', oninput: e => e.target.setCustomValidity('') });
}

function vistaNotas() {
  const sel = el('select', { ariaLabel: 'Ramo de la malla' }, el('option', { value: '', textContent: 'Otro ramo' }),
    cursosDB.map(c => el('option', { value: c.id, textContent: `${c.id} ${c.nombre}` })));
  const agregar = el('button', { className: 'primario', textContent: 'Agregar ramo', onclick: () => {
    const c = cursosDB.find(x => x.id === sel.value);
    estado.ramos.push({ sigla: c?.id || '', nombre: c?.nombre || 'Nuevo ramo', min: 4, aprox: true, evals: [] });
    cambiar();
  } });
  const tarjetas = estado.ramos.map((r, k) => {
    const salida = el('p', { className: 'resultado', role: 'status' });
    const marcar = el('button', { className: 'primario', textContent: 'Marcar aprobado en la malla', onclick: () => { estado.aprobados.push(r.sigla); cambiar(); } });
    const refrescar = () => {
      const res = calcular(r);
      salida.textContent = res.texto;
      marcar.hidden = !(res.ok && r.sigla && !estado.aprobados.includes(r.sigla));
    };
    const editar = () => { guardar(); refrescar(); };
    refrescar();
    const aprox = el('input', { type: 'checkbox', checked: r.aprox, onchange: () => { r.aprox = aprox.checked; editar(); } });
    return el('article', { className: 'caja' },
      el('div', { className: 'fila' },
        campo('Ramo', r.nombre, i => { r.nombre = i.value; editar(); }),
        campoNumero('Aprueba con', r.min, 1, 7, n => { r.min = n ?? 4; }, editar),
        el('span', {}, aprox, ' Aproximar (3,95 a 4,0)')),
      r.evals.map((e, j) => el('div', { className: 'fila' },
        campo('Evaluación', e.n, i => { e.n = i.value; editar(); }),
        campo('Fecha', e.fecha, i => { e.fecha = i.value; editar(); }, { type: 'date' }),
        campoNumero('Peso %', e.p, 0, 100, n => { e.p = n ?? 0; }, editar),
        campoNumero('Nota', e.nota, 1, 7, n => { e.nota = n; }, editar),
        el('button', { textContent: 'Quitar', onclick: () => { r.evals.splice(j, 1); cambiar(); } }))),
      el('div', { className: 'fila' },
        el('button', { textContent: 'Agregar evaluación', onclick: () => { r.evals.push({ n: 'Evaluación ' + (r.evals.length + 1), p: 0, nota: null, fecha: '' }); cambiar(); } }),
        el('button', { textContent: 'Eliminar ramo', onclick: () => { if (confirm('¿Eliminar este ramo y sus notas?')) { estado.ramos.splice(k, 1); cambiar(); } } }),
        marcar),
      salida);
  });
  return [el('h1', { textContent: 'Mis notas' }), el('div', { className: 'fila' }, sel, agregar),
    tarjetas.length ? tarjetas : el('p', { textContent: 'Agrega un ramo para calcular tus notas.' })];
}

function vistaRecomendados() {
  const oferta = new Set(datosCursos.map(c => c.sigla));
  const libres = cursosDB.filter(c => !estado.aprobados.includes(c.id) && !faltantes(c).length);
  const lista = libres.map(c => el('div', { className: 'caja fila' },
    el('span', { className: 'nombre', textContent: `${c.id} ${c.nombre} (semestre ${c.semestre})` }),
    oferta.has(c.id) ? el('button', { textContent: 'Ver secciones', onclick: () => verCurso(c.id) })
      : el('span', { textContent: /^CFG|OPTATIVO/.test(c.id + c.nombre) ? 'Busca por "CFG" u "optativo" en Buscacursos' : 'No está en la oferta cargada' })));
  return [el('h1', { textContent: 'Ramos que puedes tomar' }), lista];
}

function verCurso(sigla) {
  activa = 'Buscacursos'; dibujar();
  const i = $('busca').contentDocument?.getElementById('course-search');
  if (i) { i.value = sigla; ['input', 'keyup'].forEach(t => i.dispatchEvent(new Event(t, { bubbles: true }))); }
}

function dibujar() {
  [...$('nav').children].forEach(b => b.textContent === activa ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'));
  const esBusca = activa === 'Buscacursos';
  $('busca').hidden = !esBusca; $('vista').hidden = esBusca;
  if (esBusca) return;
  const y = $('vista').scrollTop, x = document.querySelector('.malla')?.scrollLeft;
  $('vista').replaceChildren(...[{ Malla: vistaMalla, Notas: vistaNotas, Recomendados: vistaRecomendados }[activa]()].flat(2));
  $('vista').scrollTop = y;
  if (x) document.querySelector('.malla')?.scrollTo(x, 0);
}

// El buscacursos se muestra sin su encabezado y se adapta a pantallas angostas
function ajustarBusca() {
  const d = $('busca').contentDocument;
  d?.head.append(el('style', { textContent: 'header{display:none}@media(max-width:1000px){body{overflow:auto;height:auto}.container{flex-direction:column;overflow:visible;flex:none}.controls{width:100%;overflow:visible}.schedule-view{flex:none;overflow-x:auto}#schedule-table{min-width:640px}}' }));
}
$('busca').addEventListener('load', ajustarBusca);
if ($('busca').contentDocument?.readyState === 'complete') ajustarBusca();

async function entrar(user) {
  const { data, error } = await db.from('datos_usuario').select('contenido').maybeSingle();
  // Si la carga falla no se abre, para no sobrescribir datos guardados
  if (error) { $('aviso').textContent = 'No se pudieron cargar tus datos. ¿Ejecutaste schema.sql?'; return; }
  usuario = user; estado = { ...vacio(), ...data?.contenido }; abrir();
}
async function acceder(crear) {
  if (!db) { $('aviso').textContent = 'No se pudo cargar el servicio de cuentas.'; return; }
  if (!$('login').reportValidity()) return;
  const cred = { email: $('correo').value, password: $('clave').value };
  const { data, error } = crear
    ? await db.auth.signUp({ ...cred, options: { emailRedirectTo: location.href } })
    : await db.auth.signInWithPassword(cred);
  if (error) $('aviso').textContent = 'No se pudo: ' + error.message;
  else if (data.session) entrar(data.user);
  else $('aviso').textContent = 'Revisa tu correo para confirmar la cuenta.';
}
$('login').onsubmit = e => { e.preventDefault(); acceder(false); };
$('crear').onclick = () => acceder(true);
$('invitado').onclick = () => { estado = leerLocal('plataforma', { ...vacio(), aprobados: leerLocal('cursosAprobados', []) }); abrir(); };
$('salir').onclick = async () => {
  if ($('estado').textContent === 'Guardando…') { alert('Espera a que termine de guardar.'); return; }
  if (usuario) await db.auth.signOut();
  location.reload();
};
db?.auth.getSession().then(({ data }) => { if (data.session) entrar(data.session.user); });
