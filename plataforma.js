const $ = id => document.getElementById(id);
function el(tag, props = {}, ...hijos) {
  const n = Object.assign(document.createElement(tag), props);
  n.append(...hijos.flat()); return n;
}
const db = window.supabase ? window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY) : null;
const PESTANAS = ['Resumen', 'Malla', 'Notas', 'Recomendados', 'Buscacursos'];
let estado, usuario = null, activa = 'Resumen', temporizador, cola = Promise.resolve();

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
  restaurarHorario();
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
        className: 'ramo ' + c.tipo + ' ' + (ok ? 'aprobado' : f.length ? 'bloqueado' : 'disponible'),
        onclick: () => {
          if (!ok && f.length && !confirm('Falta: ' + f.join(', ') + '. ¿Marcarlo igual como aprobado?')) return;
          estado.aprobados = ok ? estado.aprobados.filter(x => x !== c.id) : [...estado.aprobados, c.id];
          cambiar();
        }
      }, c.nombre, el('small', { textContent: `${c.id}, ${c.creditos} cr. ${ok ? '✓ Aprobado' : f.length ? 'Requiere ' + f.join(', ') : 'Disponible'}` }));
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
      salida.dataset.ok = res.ok ?? '';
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

// Agrega o quita una sección del horario del buscacursos sin cambiar de pestaña
const enHorario = (sigla, id) => !!$('busca').contentWindow.eval?.('typeof horarioSeleccionado !== "undefined" ? horarioSeleccionado : []')
  .some(c => c.sigla === sigla && c.seccionId === id);
function botonSumar(sigla, seccion) {
  const b = el('button', { className: 'sumar' });
  b.dataset.sigla = sigla; b.dataset.id = seccion.id;
  pintar(b);
  b.onclick = () => {
    const w = $('busca').contentWindow;
    if (!w.crearOpcionSeccion) { alert('El buscacursos aún está cargando. Intenta de nuevo.'); return; }
    if (enHorario(sigla, seccion.id)) w.removeCourse(sigla, seccion.id);
    // Usa el mismo botón del buscacursos: avisa topes y reemplaza otra sección del ramo
    else w.crearOpcionSeccion(datosCursos.find(c => c.sigla === sigla), seccion, '', '').querySelector('button').click();
    dibujar();
    document.querySelector(`.sumar[data-sigla="${sigla}"]`)?.focus({ preventScroll: true });
  };
  return b;
}
function pintar(b) {
  const esta = enHorario(b.dataset.sigla, b.dataset.id);
  b.textContent = esta ? '✓' : '+';
  b.title = esta ? 'Quitar del horario' : 'Agregar al horario';
  b.ariaLabel = `${b.title}: ${b.dataset.sigla}, sección ${b.dataset.id}`;
  b.ariaPressed = String(esta);
}

// Con una sola sección se muestra directo; con varias, dentro de un desplegable
const conSecciones = (n, lista) => n === 1 ? lista
  : el('details', {}, el('summary', { textContent: `${n} secciones en el buscacursos` }), lista);

function vistaRecomendados() {
  const oferta = new Map(datosCursos.map(c => [c.sigla, c]));
  const libres = cursosDB.filter(c => !estado.aprobados.includes(c.id) && !faltantes(c).length);
  const generico = c => c.tipo === 'formacion-general' && c.id.startsWith('CFG') ? 'cfg' : c.tipo === 'optativo' ? 'optativo' : '';
  const ofrecidos = libres.filter(c => oferta.has(c.id)).sort((a, b) => a.semestre - b.semestre);
  const genericos = libres.filter(c => generico(c));
  const sinOferta = libres.filter(c => !oferta.has(c.id) && !generico(c));
  const titulo = c => `${c.nombre} (${c.id}, semestre ${c.semestre}, ${c.creditos} créditos)`;
  const tarjeta = c => {
    const secciones = oferta.get(c.id).secciones;
    // Ramo ya agregado: queda en una línea, con la sección elegida
    const elegida = secciones.find(x => enHorario(c.id, x.id));
    if (elegida) return el('article', { className: 'caja compacta' },
      el('div', {}, el('strong', { textContent: c.nombre }),
        el('small', { textContent: `Sección ${elegida.id}: ${elegida.horario.map(h => `${h.dia} ${h.inicio}-${h.fin}`).join('; ')}` })),
      botonSumar(c.id, elegida));
    return el('article', { className: 'caja' },
      el('h3', { textContent: titulo(c) }),
      conSecciones(secciones.length, el('ul', { className: 'secciones' }, secciones.map(x => el('li', {}, el('div', {},
          el('strong', { textContent: `Sección ${x.id}: ${x.profesor || 'Sin profesor informado'}` }),
          el('div', { textContent: x.horario.map(h => `${h.dia} ${h.inicio}-${h.fin}`).join('; ') || 'Sin horario informado' }),
          el('small', { textContent: x.carrera || '' })), botonSumar(c.id, x))))));
  };
  return [el('h1', { textContent: 'Ramos que puedes tomar' }),
    el('button', { textContent: 'Ver mi horario', onclick: () => { activa = 'Buscacursos'; dibujar(); } }),
    el('h2', { textContent: `Con oferta este semestre (${ofrecidos.length})` }), ofrecidos.map(tarjeta),
    genericos.length ? [el('h2', { textContent: 'Formación general y optativos' }), el('div', { className: 'caja fila' },
      el('span', { className: 'nombre', textContent: `Tienes ${genericos.length} cupos pendientes de este tipo.` }),
      [...new Set(genericos.map(generico))].map(q => el('button', { textContent: q === 'cfg' ? 'Ver CFG' : 'Ver optativos', onclick: () => verCurso(q) })))] : [],
    sinOferta.length ? [el('h2', { textContent: `Sin oferta en la carga actual (${sinOferta.length})` }),
      el('ul', { className: 'caja' }, sinOferta.map(c => el('li', { textContent: titulo(c) })))] : []];
}

function proximas() {
  const hoy = new Date().toLocaleDateString('sv');
  return estado.ramos.flatMap(r => r.evals.filter(e => e.fecha >= hoy && e.nota == null).map(e => ({ ...e, ramo: r.nombre })))
    .sort((a, b) => a.fecha.localeCompare(b.fecha));
}
function descargarCalendario() {
  const limpio = t => t.replace(/[\\;,]/g, '\\$&');
  const sello = new Date().toISOString().replace(/[-:]|\.\d+/g, '');
  const eventos = proximas().map((e, i) => ['BEGIN:VEVENT', `UID:${sello}-${i}@micarrera`, `DTSTAMP:${sello}`,
    `DTSTART;VALUE=DATE:${e.fecha.replaceAll('-', '')}`, `SUMMARY:${limpio(e.n + ' - ' + e.ramo)}`, 'END:VEVENT'].join('\r\n'));
  const url = URL.createObjectURL(new Blob([['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Mi carrera//ES', ...eventos, 'END:VCALENDAR'].join('\r\n')], { type: 'text/calendar' }));
  el('a', { href: url, download: 'evaluaciones.ics' }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function vistaResumen() {
  const hechos = cursosDB.filter(c => estado.aprobados.includes(c.id));
  const suma = l => l.reduce((t, c) => t + c.creditos, 0);
  const total = suma(cursosDB), creditos = suma(hechos);
  const dato = (valor, texto) => el('div', { className: 'caja dato' }, el('strong', { textContent: valor }), el('span', { textContent: texto }));
  const fechas = proximas();
  return [el('h1', { textContent: 'Resumen' }),
    el('div', { className: 'datos' }, dato(Math.round(creditos / total * 100) + '%', 'de avance de la carrera'),
      dato(`${creditos} / ${total}`, 'créditos aprobados'), dato(`${hechos.length} / ${cursosDB.length}`, 'ramos aprobados')),
    el('progress', { max: total, value: creditos, ariaLabel: 'Avance de la carrera' }),
    el('section', { className: 'caja' }, el('h2', { textContent: 'Próximas evaluaciones' }),
      fechas.length ? [el('ul', {}, fechas.slice(0, 8).map(e => el('li', { textContent: `${e.fecha.split('-').reverse().join('/')}: ${e.n}, ${e.ramo} (${e.p}%)` }))),
        el('button', { textContent: 'Descargar para mi calendario', onclick: descargarCalendario })]
        : el('p', { textContent: 'Agrega fechas a tus evaluaciones en Notas.' })),
    el('section', { className: 'caja' }, el('h2', { textContent: 'Estado de tus ramos' }),
      estado.ramos.length ? el('ul', {}, estado.ramos.map(r => el('li', {}, el('strong', { textContent: r.nombre + ': ' }), calcular(r).texto)))
        : el('p', { textContent: 'Agrega tus ramos en Notas.' }))];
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
  $('vista').replaceChildren(...[{ Resumen: vistaResumen, Malla: vistaMalla, Notas: vistaNotas, Recomendados: vistaRecomendados }[activa]()].flat(2));
  $('vista').scrollTop = y;
  if (x) document.querySelector('.malla')?.scrollTo(x, 0);
}

// El horario se restaura una vez y luego se guarda con cada cambio
let restaurado = false;
function restaurarHorario() {
  const w = $('busca').contentWindow;
  if (restaurado || !estado || !w?.addCourseToSchedule) return;
  for (const h of estado.horario || []) {
    const curso = datosCursos.find(c => c.sigla === h.sigla);
    const seccion = curso?.secciones.find(x => x.id === h.id);
    if (seccion) w.addCourseToSchedule(curso, seccion);
  }
  const original = w.renderSelectedList;
  w.renderSelectedList = () => {
    original();
    estado.horario = w.eval('horarioSeleccionado').map(c => ({ sigla: c.sigla, id: c.seccionId }));
    guardar();
  };
  restaurado = true;
  dibujar();
}

// El buscacursos se muestra sin su encabezado y se adapta a pantallas angostas
function ajustarBusca() {
  const d = $('busca').contentDocument;
  d?.head.append(el('style', { textContent: 'header{display:none}body{background:#f6f5f2}.controls>h2,.schedule-view>h2,.profesor-label,#schedule-table th{color:#2f5d62}#schedule-table th{background:#e6eeed}.section-btn{background:#2f5d62}@media(max-width:1000px){body{overflow:auto;height:auto}.container{flex-direction:column;overflow:visible;flex:none}.controls{width:100%;overflow:visible}.schedule-view{flex:none;overflow-x:auto}#schedule-table{min-width:640px}}' }));
  restaurarHorario();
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
