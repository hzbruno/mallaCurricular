/* ==========================================================================
   MALLA CURRICULAR INTERACTIVA — lógica de la aplicación
   Requiere datos.js (CONFIG, AREAS, GRUPOS, GRUPOS_OPCIONALES, MATERIAS, ACTIVIDADES)

   Ciclo de una materia:  pendiente → curso aprobado → exonerada → pendiente
   Los créditos se cuentan solo cuando la materia está EXONERADA.

   Además de las materias, el total suma:
     - talleres:    contador manual (0 .. CONFIG.maxCreditosTalleres)
     - actividades: pasantía y proyecto de grado, créditos fijos (sí/no)
     - electivas:   materias propias que agrega el usuario (ya aprobadas)
   ========================================================================== */
'use strict';

/* ------------------------------ Constantes ------------------------------- */
const ESTADOS = ['sin-cursar', 'aprobada', 'exonerada'];

const ETIQUETA_ESTADO = {
    'sin-cursar': 'Pendiente',
    'aprobada':   'Curso aprobado',
    'exonerada':  'Exonerada',
};

const CLAVES = {
    datos: 'mallaCurricularData',
    tema:  'mallaCurricularTema',
    prefs: 'mallaCurricularPrefs',
};

const MAX_UNDO = 60;
const VERSION_DATOS = 3;   // 3: talleres y actividades (pasantía, proyecto) separados

/* -------------------------------- Estado --------------------------------- */
const materiasPorId = new Map();   // id -> materia
const habilitaA     = new Map();   // id -> [ids que la tienen como previa]
const nodos         = new Map();   // id -> <button>
const refsArea      = new Map();   // area -> { valor, barra, item }
const refsGrupo     = new Map();   // grupo -> { valor, barra }
const refsSemestre  = new Map();   // nro -> { meta, barra }
const refsActividad = new Map();   // id -> { card, boton, reqs }

const app = {
    materias: {},                                   // id -> estado
    talleres: 0,                                    // créditos manuales de talleres
    actividades: {},                                // id de ACTIVIDADES -> realizada (bool)
    electivas: [],                                  // [{ id, nombre, creditos, area }]
    validarPrevias: true,                           // respetar previas y desmarcar en cascada
    filtros: { texto: '', estado: 'todas', area: 'todas' },
};

const pilaDeshacer = [];
let titulosLogrados = { analista: false, ingeniero: false };

/* ==========================================================================
   UTILIDADES
   ========================================================================== */

function el(tag, attrs = {}, hijos = []) {
    const nodo = document.createElement(tag);
    for (const [clave, valor] of Object.entries(attrs)) {
        if (valor === null || valor === undefined) continue;
        if (clave === 'class') nodo.className = valor;
        else if (clave === 'text') nodo.textContent = valor;
        else nodo.setAttribute(clave, valor);
    }
    (Array.isArray(hijos) ? hijos : [hijos]).forEach(h => h && nodo.appendChild(h));
    return nodo;
}

/* Comparación tolerante a mayúsculas y tildes, para el buscador */
function normalizar(texto) {
    return texto.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
}

function nombreDe(id) {
    const m = materiasPorId.get(id);
    return m ? m.nombre : id;
}

/* "a", "a y b", "a, b y c" */
function enumerar(nombres) {
    if (nombres.length <= 1) return nombres.join('');
    return `${nombres.slice(0, -1).join(', ')} y ${nombres[nombres.length - 1]}`;
}

function listaLegible(nombres, maximo = 3) {
    if (nombres.length <= maximo) return nombres.join(', ');
    return `${nombres.slice(0, maximo).join(', ')} y ${nombres.length - maximo} más`;
}

/* ==========================================================================
   PREVIAS
   ========================================================================== */

/* Devuelve el detalle de cada previa con su estado actual */
function evaluarPrevias(materia) {
    const detalle = [];
    materia.previas.aprobadas.forEach(id => {
        const e = app.materias[id];
        detalle.push({ id, nombre: nombreDe(id), tipo: 'curso', cumple: e === 'aprobada' || e === 'exonerada' });
    });
    materia.previas.exoneradas.forEach(id => {
        const e = app.materias[id];
        detalle.push({ id, nombre: nombreDe(id), tipo: 'examen', cumple: e === 'exonerada' });
    });
    return detalle;
}

function estaBloqueada(materia) {
    if (!app.validarPrevias) return false;
    return evaluarPrevias(materia).some(p => !p.cumple);
}

function previasFaltantes(materia) {
    return evaluarPrevias(materia)
        .filter(p => !p.cumple)
        .map(p => p.tipo === 'examen' ? `${p.nombre} (examen)` : p.nombre);
}

/* Requisitos de una actividad (pasantía, proyecto), medidos sin contar
   los créditos de la propia actividad. */
function evaluarRequisitosActividad(act) {
    const req = act.requisitos || {};
    const { total, porArea } = calcularCreditos({ excluir: act.id });
    const lista = [];
    if (req.minCreditos) lista.push({ label: 'Créditos aprobados', actual: total, min: req.minCreditos });
    Object.entries(req.minArea || {}).forEach(([area, min]) =>
        lista.push({ label: AREAS[area].nombre, actual: porArea[area], min }));
    return lista.map(r => ({ ...r, cumple: r.actual >= r.min }));
}

function cumpleActividad(act) {
    if (!app.validarPrevias) return true;
    return evaluarRequisitosActividad(act).every(r => r.cumple);
}

/* Si una materia o actividad marcada perdió sus previas/requisitos, se desmarca.
   Se repite hasta estabilizar, porque desmarcar una puede bloquear a otras. */
function resolverCascada() {
    const desmarcadas = [];
    if (!app.validarPrevias) return desmarcadas;

    let seguir = true;
    while (seguir) {
        seguir = false;
        for (const materia of MATERIAS) {
            if (app.materias[materia.id] !== 'sin-cursar' && estaBloqueada(materia)) {
                app.materias[materia.id] = 'sin-cursar';
                desmarcadas.push(materia.nombre);
                seguir = true;
            }
        }
        for (const act of ACTIVIDADES) {
            if (app.actividades[act.id] && !cumpleActividad(act)) {
                app.actividades[act.id] = false;
                desmarcadas.push(act.nombre);
                seguir = true;
            }
        }
    }
    return desmarcadas;
}

/* ==========================================================================
   CONSTRUCCIÓN DE LA INTERFAZ
   ========================================================================== */

function crearTarjeta(materia) {
    const btn = el('button', {
        class: 'btn',
        id: materia.id,
        type: 'button',
        'data-id': materia.id,
        'data-area': materia.area,
        'data-estado': 'sin-cursar',
    }, [
        el('span', { class: 'btn-nombre', text: materia.nombre }),
        el('span', { class: 'btn-meta' }, [
            el('span', { class: 'btn-creditos' }, [
                el('span', { class: 'btn-area', 'data-area': materia.area, title: AREAS[materia.area].nombre }),
                document.createTextNode(`${materia.creditos} cr · ${AREAS[materia.area].corto}`),
            ]),
            el('span', { class: 'btn-estado' }),
        ]),
    ]);
    nodos.set(materia.id, btn);
    return btn;
}

function renderMalla() {
    const cont = document.getElementById('malla-grid');
    const semestres = [...new Set(MATERIAS.filter(m => m.semestre).map(m => m.semestre))].sort((a, b) => a - b);

    semestres.forEach(nro => {
        const meta   = el('span', { class: 'semester-meta' });
        const barra  = el('div',  { class: 'semester-bar-fill' });
        const header = el('header', { class: 'semester-header' }, [
            el('span', { class: 'semester-num', text: String(nro) }),
            el('span', { class: 'semester-title', text: 'Semestre' }),
            meta,
            el('div', { class: 'semester-bar-track' }, barra),
        ]);

        const grid = el('div', { class: 'semester-grid' });
        MATERIAS.filter(m => m.semestre === nro).forEach(m => grid.appendChild(crearTarjeta(m)));

        cont.appendChild(el('section', { class: 'semester-column', 'data-semestre': String(nro) }, [header, grid]));
        refsSemestre.set(nro, { meta, barra });
    });
}

function renderOpcionales() {
    const cont = document.getElementById('opcionales');

    GRUPOS_OPCIONALES.forEach(grupo => {
        const materias = MATERIAS.filter(m => m.grupoOpt === grupo.id);
        if (!materias.length) return;

        const fila = el('div', { class: 'row' });
        materias.forEach(m => fila.appendChild(crearTarjeta(m)));

        cont.appendChild(el('div', { class: 'opt-group' }, [
            el('div', { class: 'group-label', 'data-area': grupo.area, text: grupo.nombre }),
            fila,
        ]));
    });
}

function crearItemArea(area) {
    const info  = AREAS[area];
    const valor = el('span', { class: 'mini-valor', text: '0' });
    const cab   = el('div', { class: 'subject-item-header' }, [
        el('h4', { text: info.nombre }),
        el('div', { class: 'mini-progress' }, [
            valor,
            el('span', { class: 'mini-max', text: info.max > 0 ? `/ ${info.max}` : 'créditos' }),
        ]),
    ]);

    const item = el('div', { class: 'subject-item', 'data-area': area }, cab);
    let barra = null;
    if (info.max > 0) {
        barra = el('div', { class: 'mini-bar-fill' });
        item.appendChild(el('div', { class: 'mini-bar-track' }, barra));
    }
    refsArea.set(area, { valor, barra });
    return item;
}

function crearTarjetaGrupo(clave, ancha) {
    const info   = GRUPOS[clave];
    const areas  = Object.keys(AREAS).filter(a => AREAS[a].grupo === clave);
    const valor  = el('span', { class: 'group-valor', text: '0' });
    const barra  = el('div', { class: 'group-bar-fill' });

    const cuerpo = el('div', { class: ancha ? 'subject-grid-internal' : 'subject-list' });
    areas.forEach(a => cuerpo.appendChild(crearItemArea(a)));

    refsGrupo.set(clave, { valor, barra });

    return el('article', { class: `area-card${ancha ? ' wide-card' : ''}` }, [
        el('div', { class: 'card-header' }, [
            el('h3', { text: info.nombre }),
            el('span', { class: 'group-badge', text: `Mín. ${info.min}` }),
        ]),
        el('div', { class: 'group-total' }, [valor, el('span', { class: 'group-total-max', text: `/ ${info.min}` })]),
        el('div', { class: 'group-bar-track' }, barra),
        info.nota ? el('p', { class: 'info-text', text: info.nota }) : null,
        el('hr', { class: 'divider' }),
        cuerpo,
    ]);
}

function renderResumen() {
    const cont = document.getElementById('resumen');
    const columna = el('div', { class: 'summary-col' }, [
        crearTarjetaGrupo('basicas', false),
        crearTarjetaGrupo('complementarias', false),
    ]);
    cont.appendChild(el('div', { class: 'summary-grid' }, [columna, crearTarjetaGrupo('tecnicas', true)]));
}

function crearTarjetaTitulo(clave, titulo, descripcion, meta) {
    return el('article', { class: 'titulo-card' }, [
        el('div', { class: 'titulo-header' }, [
            el('h3', { text: titulo }),
            el('span', { class: 'badge-status', id: `estado-${clave}`, text: 'En curso' }),
        ]),
        el('p', { class: 'desc-text', text: descripcion }),
        el('div', { class: 'progress-bar-container' }, el('div', { class: 'progress-bar', id: `bar-${clave}` })),
        el('div', { class: 'progress-text' }, [
            el('span', { id: `creditos-${clave}`, text: '0' }),
            el('span', { text: ` / ${meta} créditos` }),
        ]),
        el('ul', { class: 'req-list', id: `requisitos-${clave}` }),
    ]);
}

function renderTitulos() {
    const cont = document.getElementById('titulos');
    const areasAnalista = CONFIG.requisitosAnalista.map(r => `«${AREAS[r.area].nombre}»`);
    const obligatorias = ACTIVIDADES.filter(a => a.requeridaPara === 'ingeniero').map(a => `el ${a.nombre}`);

    cont.appendChild(crearTarjetaTitulo(
        'analista', 'Analista en Computación',
        `Requiere ${CONFIG.creditosAnalista} créditos y mínimos específicos en ${enumerar(areasAnalista)}.`,
        CONFIG.creditosAnalista));
    cont.appendChild(crearTarjetaTitulo(
        'ingeniero', 'Ingeniero en Computación',
        `Requiere ${CONFIG.creditosIngeniero} créditos totales respetando los mínimos de cada grupo` +
        (obligatorias.length ? `, más ${enumerar(obligatorias)}.` : '.'),
        CONFIG.creditosIngeniero));
}

/* Valores que salen de CONFIG y se muestran en el HTML estático */
function renderConfig() {
    document.getElementById('creditos-meta').textContent = `de ${CONFIG.creditosIngeniero} créditos`;
    document.getElementById('max-talleres').textContent = CONFIG.maxCreditosTalleres;

    const marcador = document.getElementById('marcador-analista');
    marcador.style.left = `${(CONFIG.creditosAnalista / CONFIG.creditosIngeniero) * 100}%`;
    marcador.title = `Analista en Computación: ${CONFIG.creditosAnalista} créditos`;
    marcador.dataset.label = `Analista ${CONFIG.creditosAnalista}`;
}

function renderActividades() {
    const cont = document.getElementById('actividades');
    ACTIVIDADES.forEach(act => {
        const reqs  = el('ul', { class: 'req-list' });
        const boton = el('button', { class: 'actividad-toggle', type: 'button', 'data-actividad': act.id });
        const card  = el('article', { class: 'actividad-card', 'data-area': act.area, 'data-hecha': 'false' }, [
            el('div', { class: 'titulo-header' }, [
                el('h3', { text: act.nombre }),
                el('span', { class: 'actividad-creditos', text: `+${act.creditos} créditos` }),
            ]),
            el('p', { class: 'desc-text', text: act.descripcion }),
            act.requisitos ? el('p', { class: 'actividad-sub', text: 'Requisitos' }) : null,
            reqs,
            boton,
        ]);
        refsActividad.set(act.id, { card, boton, reqs });
        cont.appendChild(card);
    });
}

function renderFormElectivas() {
    const select = document.getElementById('electiva-area');
    Object.entries(AREAS)
        .sort((a, b) => a[1].nombre.localeCompare(b[1].nombre))
        .forEach(([id, info]) => select.appendChild(el('option', { value: id, text: info.nombre })));

    const creditos = document.getElementById('electiva-creditos');
    creditos.min = CONFIG.electivaMinCreditos;
    creditos.max = CONFIG.electivaMaxCreditos;
}

function renderElectivas() {
    const lista = document.getElementById('electivas-lista');
    lista.innerHTML = '';
    document.getElementById('electivas-vacio').hidden = app.electivas.length > 0;

    app.electivas.forEach(e => lista.appendChild(el('li', { class: 'electiva-item', 'data-area': e.area }, [
        el('span', { class: 'electiva-nombre', text: e.nombre }),
        el('span', { class: 'electiva-meta', text: `${e.creditos} créditos · ${AREAS[e.area].nombre}` }),
        el('button', {
            class: 'electiva-quitar', type: 'button', 'data-electiva': e.id,
            'aria-label': `Quitar ${e.nombre}`, title: 'Quitar', text: '×',
        }),
    ])));
}

function renderFiltroAreas() {
    const select = document.getElementById('filtro-area');
    Object.entries(AREAS)
        .sort((a, b) => a[1].nombre.localeCompare(b[1].nombre))
        .forEach(([id, info]) => select.appendChild(el('option', { value: id, text: info.nombre })));
}

/* ==========================================================================
   CÁLCULO Y ACTUALIZACIÓN
   ========================================================================== */

/* `excluir`: id de una actividad cuyos créditos no se cuentan (para medir
   sus propios requisitos). */
function calcularCreditos({ excluir = null } = {}) {
    const porArea = {};
    Object.keys(AREAS).forEach(a => porArea[a] = 0);

    let total = 0;
    const conteo = { exoneradas: 0, aprobadas: 0, pendientes: 0, disponibles: 0, bloqueadas: 0 };

    MATERIAS.forEach(materia => {
        const estado = app.materias[materia.id];
        if (estado === 'exonerada') {
            total += materia.creditos;
            porArea[materia.area] += materia.creditos;
            conteo.exoneradas++;
        } else if (estado === 'aprobada') {
            conteo.aprobadas++;
        } else {
            conteo.pendientes++;
            if (estaBloqueada(materia)) conteo.bloqueadas++;
            else conteo.disponibles++;
        }
    });

    const desglose = { materias: total, electivas: 0, talleres: app.talleres, actividades: {} };

    app.electivas.forEach(e => {
        total += e.creditos;
        porArea[e.area] += e.creditos;
        desglose.electivas += e.creditos;
    });

    /* Los créditos manuales de talleres van al área de Talleres */
    total += app.talleres;
    porArea.actint += app.talleres;

    /* Pasantía y proyecto: créditos fijos si están realizados */
    ACTIVIDADES.forEach(act => {
        const suma = app.actividades[act.id] && act.id !== excluir ? act.creditos : 0;
        total += suma;
        porArea[act.area] += suma;
        desglose.actividades[act.id] = suma;
    });

    const porGrupo = { basicas: 0, tecnicas: 0, complementarias: 0 };
    Object.entries(AREAS).forEach(([area, info]) => porGrupo[info.grupo] += porArea[area]);

    return { total, porArea, porGrupo, conteo, desglose };
}

function actualizarTarjetas() {
    MATERIAS.forEach(materia => {
        const btn = nodos.get(materia.id);
        const estado = app.materias[materia.id];
        const bloqueada = estado === 'sin-cursar' && estaBloqueada(materia);

        btn.dataset.estado = estado;
        btn.classList.toggle('is-bloqueada', bloqueada);
        btn.classList.toggle('is-disponible', !bloqueada && estado === 'sin-cursar');
        btn.setAttribute('aria-disabled', bloqueada ? 'true' : 'false');
        btn.setAttribute('aria-pressed', estado === 'sin-cursar' ? 'false' : 'true');
        btn.setAttribute('aria-label', `${materia.nombre}. ${materia.creditos} créditos. ${bloqueada ? 'Bloqueada, faltan previas' : ETIQUETA_ESTADO[estado]}`);

        const etiqueta = btn.querySelector('.btn-estado');
        if (bloqueada)                    etiqueta.textContent = 'Bloqueada';
        else if (estado === 'aprobada')   etiqueta.textContent = 'A examen';
        else if (estado === 'exonerada')  etiqueta.textContent = '✓ Exonerada';
        else                              etiqueta.textContent = 'Disponible';
    });
}

function actualizarSemestres() {
    refsSemestre.forEach((refs, nro) => {
        const materias = MATERIAS.filter(m => m.semestre === nro);
        const hechas = materias.filter(m => app.materias[m.id] === 'exonerada');
        const creditosTotal = materias.reduce((acc, m) => acc + m.creditos, 0);
        const creditosHechos = hechas.reduce((acc, m) => acc + m.creditos, 0);

        refs.meta.textContent = `${creditosHechos} de ${creditosTotal} cr`;
        refs.meta.title = `${hechas.length} de ${materias.length} materias exoneradas`;
        refs.barra.style.width = `${creditosTotal ? (creditosHechos / creditosTotal) * 100 : 0}%`;
        refs.barra.classList.toggle('is-complete', creditosHechos === creditosTotal && creditosTotal > 0);
    });
}

function actualizarResumen({ porArea, porGrupo }) {
    refsArea.forEach((refs, area) => {
        const max = AREAS[area].max;
        refs.valor.textContent = porArea[area];
        if (refs.barra) {
            const pct = max > 0 ? Math.min((porArea[area] / max) * 100, 100) : 0;
            refs.barra.style.width = `${pct}%`;
            refs.barra.classList.toggle('is-complete', max > 0 && porArea[area] >= max);
        }
    });

    refsGrupo.forEach((refs, grupo) => {
        const min = GRUPOS[grupo].min;
        refs.valor.textContent = porGrupo[grupo];
        refs.valor.classList.toggle('is-complete', porGrupo[grupo] >= min);
        refs.barra.style.width = `${Math.min((porGrupo[grupo] / min) * 100, 100)}%`;
        refs.barra.classList.toggle('is-complete', porGrupo[grupo] >= min);
    });
}

/* Cada requisito es numérico ({ label, actual, min }) o de sí/no ({ label, hecho }) */
function pintarRequisitos(contenedor, requisitos) {
    contenedor.innerHTML = '';
    requisitos.forEach(req => {
        const binario = typeof req.hecho === 'boolean';
        const cumple = binario ? req.hecho : req.actual >= req.min;
        contenedor.appendChild(el('li', {
            class: `req-item${cumple ? ' ok' : ''}`,
            text: binario ? `${req.label}: ${req.hecho ? '✓' : 'pendiente'}` : `${req.label}: ${req.actual}/${req.min}`,
        }));
    });
}

function actualizarActividades() {
    ACTIVIDADES.forEach(act => {
        const refs = refsActividad.get(act.id);
        const hecha = !!app.actividades[act.id];
        const reqs = evaluarRequisitosActividad(act);
        const bloqueada = !hecha && app.validarPrevias && reqs.some(r => !r.cumple);
        const etiqueta = hecha ? '✓ Realizada' : bloqueada ? 'Faltan requisitos' : 'Marcar como realizada';

        refs.card.dataset.hecha = hecha ? 'true' : 'false';
        refs.card.classList.toggle('is-bloqueada', bloqueada);
        pintarRequisitos(refs.reqs, reqs);

        refs.boton.textContent = etiqueta;
        refs.boton.title = hecha ? 'Clic para desmarcar' : '';
        refs.boton.setAttribute('aria-pressed', hecha ? 'true' : 'false');
        refs.boton.setAttribute('aria-disabled', bloqueada ? 'true' : 'false');
        refs.boton.setAttribute('aria-label', `${act.nombre}, ${act.creditos} créditos. ${hecha ? 'Realizada' : etiqueta}`);
    });
}

function actualizarTitulos({ total, porArea, porGrupo }, silencioso) {
    /* --- Analista --- */
    const reqAnalista = CONFIG.requisitosAnalista.map(r => ({
        label: AREAS[r.area].corto, min: r.min, actual: porArea[r.area],
    }));
    const analistaOk = total >= CONFIG.creditosAnalista && reqAnalista.every(r => r.actual >= r.min);

    document.getElementById('bar-analista').style.width = `${Math.min((total / CONFIG.creditosAnalista) * 100, 100)}%`;
    document.getElementById('creditos-analista').textContent = total;
    pintarRequisitos(document.getElementById('requisitos-analista'), reqAnalista);

    /* --- Ingeniero --- */
    const reqIngeniero = [
        ...Object.entries(GRUPOS).map(([clave, info]) => ({
            label: info.nombre.split(',')[0], min: info.min, actual: porGrupo[clave],
        })),
        ...ACTIVIDADES.filter(a => a.requeridaPara === 'ingeniero').map(a => ({
            label: a.nombre, hecho: !!app.actividades[a.id],
        })),
    ];
    const ingenieroOk = total >= CONFIG.creditosIngeniero &&
        reqIngeniero.every(r => typeof r.hecho === 'boolean' ? r.hecho : r.actual >= r.min);

    document.getElementById('bar-ingeniero').style.width = `${Math.min((total / CONFIG.creditosIngeniero) * 100, 100)}%`;
    document.getElementById('creditos-ingeniero').textContent = total;
    pintarRequisitos(document.getElementById('requisitos-ingeniero'), reqIngeniero);

    [['analista', analistaOk, 'Analista en Computación'], ['ingeniero', ingenieroOk, 'Ingeniero en Computación']]
        .forEach(([clave, cumple, nombre]) => {
            const badge = document.getElementById(`estado-${clave}`);
            badge.textContent = cumple ? '¡Completado!' : 'En curso';
            badge.className = `badge-status${cumple ? ' completado' : ''}`;

            if (cumple && !titulosLogrados[clave] && !silencioso) {
                notificar(`🎓 ¡Cumpliste los requisitos de ${nombre}!`, { tipo: 'exito', duracion: 7000 });
            }
            titulosLogrados[clave] = cumple;
        });
}

function actualizarEncabezado({ total, conteo, desglose }) {
    const pct = Math.min((total / CONFIG.creditosIngeniero) * 100, 100);

    document.getElementById('creditos-total').textContent = total;
    document.getElementById('creditos-bar-global').style.width = `${pct}%`;
    document.getElementById('stat-exoneradas').textContent = conteo.exoneradas;
    document.getElementById('stat-disponibles').textContent = conteo.disponibles;
    document.getElementById('stat-bloqueadas').textContent = conteo.bloqueadas;
    document.getElementById('stat-restantes').textContent = Math.max(CONFIG.creditosIngeniero - total, 0);

    const partes = [`Materias ${desglose.materias}`, `Electivas propias ${desglose.electivas}`, `Talleres ${desglose.talleres}`];
    ACTIVIDADES.forEach(a => partes.push(`${a.nombre} ${desglose.actividades[a.id]}`));
    document.getElementById('status-desglose').textContent = partes.join(' · ');
}

/* Recalcula todo y refresca la UI. Devuelve las materias desmarcadas en cascada. */
function refrescar({ silencioso = false } = {}) {
    const desmarcadas = resolverCascada();
    const totales = calcularCreditos();

    actualizarTarjetas();
    actualizarSemestres();
    actualizarActividades();
    actualizarContadorTalleres();
    renderElectivas();
    actualizarResumen(totales);
    actualizarTitulos(totales, silencioso);
    actualizarEncabezado(totales);
    aplicarFiltros();

    return desmarcadas;
}

/* ==========================================================================
   INTERACCIÓN CON LAS MATERIAS
   ========================================================================== */

function instantanea() {
    return {
        materias: { ...app.materias },
        talleres: app.talleres,
        actividades: { ...app.actividades },
        electivas: app.electivas.map(e => ({ ...e })),
    };
}

function apilarDeshacer() {
    pilaDeshacer.push(instantanea());
    if (pilaDeshacer.length > MAX_UNDO) pilaDeshacer.shift();
}

function deshacer() {
    if (!pilaDeshacer.length) {
        notificar('No hay nada para deshacer.');
        return;
    }
    const previo = pilaDeshacer.pop();
    app.materias = previo.materias;
    app.talleres = previo.talleres;
    app.actividades = previo.actividades;
    app.electivas = previo.electivas;
    refrescar({ silencioso: true });
    guardarProgreso();
    notificar('Cambio deshecho.');
}

function alternarMateria(id, haciaAtras) {
    const materia = materiasPorId.get(id);
    if (!materia) return;

    if (app.materias[id] === 'sin-cursar' && estaBloqueada(materia)) {
        notificar(`«${materia.nombre}» necesita: ${listaLegible(previasFaltantes(materia))}.`, { tipo: 'aviso' });
        return;
    }

    apilarDeshacer();

    const actual = ESTADOS.indexOf(app.materias[id]);
    const paso = haciaAtras ? -1 : 1;
    app.materias[id] = ESTADOS[(actual + paso + ESTADOS.length) % ESTADOS.length];

    const desmarcadas = refrescar();
    guardarProgreso();
    avisarDesmarcadas(desmarcadas);
}

function avisarDesmarcadas(desmarcadas) {
    if (!desmarcadas.length) return;
    const texto = desmarcadas.length === 1
        ? `«${desmarcadas[0]}» dejó de cumplir sus previas o requisitos y se desmarcó.`
        : `Se desmarcaron ${desmarcadas.length} materias o actividades que dejaron de cumplir previas o requisitos: ${listaLegible(desmarcadas)}.`;
    notificar(texto, { tipo: 'aviso', duracion: 8000, accion: { label: 'Deshacer', fn: deshacer } });
}

/* Resalta previas (lo que necesita) y habilitadas (lo que destraba) */
function resaltarRelaciones(id) {
    limpiarResaltado();
    const materia = materiasPorId.get(id);
    if (!materia) return;

    nodos.get(id)?.classList.add('rel-foco');
    [...materia.previas.aprobadas, ...materia.previas.exoneradas]
        .forEach(dep => nodos.get(dep)?.classList.add('rel-previa'));
    (habilitaA.get(id) || [])
        .forEach(dep => nodos.get(dep)?.classList.add('rel-habilita'));
    dibujarLineas(materia);
}

function limpiarResaltado() {
    nodos.forEach(btn => btn.classList.remove('rel-foco', 'rel-previa', 'rel-habilita'));
    const svg = document.getElementById('malla-lineas');
    if (svg) svg.replaceChildren();
}

/* Dibuja, detrás de las tarjetas de la malla, una curva desde cada previa
   hasta la materia y desde la materia hasta lo que habilita. Solo une
   tarjetas visibles que estén dentro de la malla (no las opcionales). */
function dibujarLineas(materia) {
    const caja = document.getElementById('malla-scroll');
    const svg = document.getElementById('malla-lineas');
    const foco = nodos.get(materia.id);
    svg.replaceChildren();
    if (!foco || !caja.contains(foco) || foco.classList.contains('is-oculta')) return;

    const ns = 'http://www.w3.org/2000/svg';
    const base = caja.getBoundingClientRect();
    const ancho = caja.scrollWidth;
    const alto = caja.scrollHeight;
    svg.setAttribute('width', ancho);
    svg.setAttribute('height', alto);
    svg.setAttribute('viewBox', `0 0 ${ancho} ${alto}`);

    const borde = (btn, lado) => {
        const r = btn.getBoundingClientRect();
        return {
            x: (lado === 'der' ? r.right : r.left) - base.left + caja.scrollLeft,
            y: r.top + r.height / 2 - base.top + caja.scrollTop,
        };
    };
    const visible = btn => btn && caja.contains(btn) && !btn.classList.contains('is-oculta');

    const trazar = (desde, hasta, clase) => {
        let a = borde(desde, 'der');
        const b = borde(hasta, 'izq');
        let curva;
        if (b.x - a.x > 8) {
            const dx = Math.max((b.x - a.x) / 2, 20);
            curva = `M${a.x},${a.y} C${a.x + dx},${a.y} ${b.x - dx},${b.y} ${b.x},${b.y}`;
        } else {
            /* Misma columna: sale y entra por la izquierda con un arco */
            a = borde(desde, 'izq');
            curva = `M${a.x},${a.y} C${a.x - 26},${a.y} ${b.x - 26},${b.y} ${b.x},${b.y}`;
        }
        const path = document.createElementNS(ns, 'path');
        path.setAttribute('d', curva);
        path.setAttribute('class', `linea ${clase}`);
        const punta = document.createElementNS(ns, 'circle');
        punta.setAttribute('cx', b.x);
        punta.setAttribute('cy', b.y);
        punta.setAttribute('r', 3.5);
        punta.setAttribute('class', `punta ${clase}`);
        svg.append(path, punta);
    };

    evaluarPrevias(materia).forEach(p => {
        const desde = nodos.get(p.id);
        if (visible(desde)) trazar(desde, foco, `linea-previa${p.cumple ? ' cumple' : ''}`);
    });
    (habilitaA.get(materia.id) || []).forEach(dep => {
        const hasta = nodos.get(dep);
        if (visible(hasta)) trazar(foco, hasta, 'linea-habilita');
    });
}

/* ==========================================================================
   TOOLTIP
   ========================================================================== */

const tooltip = { nodo: null, objetivo: null };

function construirTooltip(materia) {
    const estado = app.materias[materia.id];
    const bloqueada = estado === 'sin-cursar' && estaBloqueada(materia);
    const previas = evaluarPrevias(materia);
    const habilita = (habilitaA.get(materia.id) || []).map(nombreDe);

    const hijos = [
        el('h4', { class: 'tt-titulo', text: materia.nombre }),
        el('p', { class: 'tt-meta', text:
            `${AREAS[materia.area].nombre} · ${materia.creditos} créditos · ` +
            (materia.semestre ? `Semestre ${materia.semestre}` : 'Opcional') }),
        el('span', { class: `tt-estado estado-${bloqueada ? 'bloqueada' : estado}`,
            text: bloqueada ? 'Bloqueada' : ETIQUETA_ESTADO[estado] }),
    ];

    if (previas.length) {
        const lista = el('ul', { class: 'tt-lista' });
        previas.forEach(p => lista.appendChild(el('li', {
            class: p.cumple ? 'ok' : 'falta',
            text: `${p.cumple ? '✓' : '✗'} ${p.nombre} — ${p.tipo === 'examen' ? 'examen aprobado' : 'curso aprobado'}`,
        })));
        hijos.push(el('p', { class: 'tt-subtitulo', text: 'Previas' }), lista);
    } else {
        hijos.push(el('p', { class: 'tt-subtitulo', text: 'Sin previas' }));
    }

    if (habilita.length) {
        hijos.push(
            el('p', { class: 'tt-subtitulo', text: 'Habilita' }),
            el('p', { class: 'tt-habilita', text: listaLegible(habilita, 5) }),
        );
    }

    hijos.push(el('p', { class: 'tt-ayuda', text: 'Clic: avanzar estado · Shift + clic: retroceder' }));
    return hijos;
}

function mostrarTooltip(btn) {
    const materia = materiasPorId.get(btn.dataset.id);
    if (!materia) return;

    tooltip.objetivo = btn;
    tooltip.nodo.innerHTML = '';
    construirTooltip(materia).forEach(h => tooltip.nodo.appendChild(h));
    tooltip.nodo.classList.add('visible');
    tooltip.nodo.setAttribute('aria-hidden', 'false');
    posicionarTooltip(btn);
}

function posicionarTooltip(btn) {
    const caja = btn.getBoundingClientRect();
    const tt = tooltip.nodo.getBoundingClientRect();
    const margen = 10;

    let izq = caja.left + caja.width / 2 - tt.width / 2;
    izq = Math.max(margen, Math.min(izq, window.innerWidth - tt.width - margen));

    let arriba = caja.bottom + 8;
    if (arriba + tt.height > window.innerHeight - margen) arriba = caja.top - tt.height - 8;
    if (arriba < margen) arriba = margen;

    tooltip.nodo.style.left = `${izq}px`;
    tooltip.nodo.style.top = `${arriba}px`;
}

function ocultarTooltip() {
    tooltip.objetivo = null;
    tooltip.nodo.classList.remove('visible');
    tooltip.nodo.setAttribute('aria-hidden', 'true');
}

/* ==========================================================================
   FILTROS Y BÚSQUEDA
   ========================================================================== */

function coincideFiltro(materia) {
    const { texto, estado, area } = app.filtros;

    if (texto && !normalizar(materia.nombre).includes(texto)) return false;
    if (area !== 'todas' && materia.area !== area) return false;

    const actual = app.materias[materia.id];
    switch (estado) {
        case 'disponible': return actual === 'sin-cursar' && !estaBloqueada(materia);
        case 'bloqueada':  return actual === 'sin-cursar' && estaBloqueada(materia);
        case 'aprobada':   return actual === 'aprobada';
        case 'exonerada':  return actual === 'exonerada';
        default:           return true;
    }
}

function aplicarFiltros() {
    let visibles = 0;

    MATERIAS.forEach(materia => {
        const visible = coincideFiltro(materia);
        nodos.get(materia.id).classList.toggle('is-oculta', !visible);
        if (visible) visibles++;
    });

    document.querySelectorAll('.semester-column, .opt-group').forEach(cont => {
        cont.classList.toggle('is-oculta', !cont.querySelector('.btn:not(.is-oculta)'));
    });

    const hayFiltro = app.filtros.texto || app.filtros.estado !== 'todas' || app.filtros.area !== 'todas';
    document.getElementById('filtro-resultado').textContent =
        hayFiltro ? `${visibles} ${visibles === 1 ? 'materia' : 'materias'}` : '';

    document.querySelectorAll('.panel-vacio').forEach(nodo => {
        const panel = nodo.parentElement;
        nodo.classList.toggle('is-oculta', !!panel.querySelector('.btn:not(.is-oculta)'));
    });
}

function setFiltroEstado(valor) {
    app.filtros.estado = valor;
    document.querySelectorAll('.chip[data-filtro]').forEach(chip => {
        chip.classList.toggle('activo', chip.dataset.filtro === valor);
        chip.setAttribute('aria-pressed', chip.dataset.filtro === valor ? 'true' : 'false');
    });
    aplicarFiltros();
    guardarPreferencias();
}

/* ==========================================================================
   TALLERES
   ========================================================================== */

function cambiarCreditosTaller(delta) {
    const nuevo = app.talleres + delta;
    if (nuevo < 0 || nuevo > CONFIG.maxCreditosTalleres) return;

    apilarDeshacer();
    app.talleres = nuevo;
    const desmarcadas = refrescar();
    guardarProgreso();
    avisarDesmarcadas(desmarcadas);
}

function actualizarContadorTalleres() {
    const display = document.getElementById('displayTaller');
    display.textContent = app.talleres;
    display.classList.toggle('is-complete', app.talleres === CONFIG.maxCreditosTalleres);
    document.getElementById('taller-bar').style.width = `${(app.talleres / CONFIG.maxCreditosTalleres) * 100}%`;
}

/* ==========================================================================
   PASANTÍA Y PROYECTO DE GRADO
   ========================================================================== */

function alternarActividad(id) {
    const act = ACTIVIDADES.find(a => a.id === id);
    if (!act) return;

    if (!app.actividades[id] && !cumpleActividad(act)) {
        const faltan = evaluarRequisitosActividad(act)
            .filter(r => !r.cumple)
            .map(r => `${r.label} ${r.actual}/${r.min}`);
        notificar(`«${act.nombre}» necesita: ${listaLegible(faltan)}.`, { tipo: 'aviso' });
        return;
    }

    apilarDeshacer();
    app.actividades[id] = !app.actividades[id];
    const desmarcadas = refrescar();
    guardarProgreso();
    avisarDesmarcadas(desmarcadas);
}

/* ==========================================================================
   ELECTIVAS PROPIAS
   ========================================================================== */

function nuevoIdElectiva() {
    return `e-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

/* Devuelve una electiva válida o null */
function sanearElectiva(dato) {
    if (!dato || typeof dato !== 'object') return null;
    const nombre = typeof dato.nombre === 'string' ? dato.nombre.trim().slice(0, 60) : '';
    const creditos = Math.round(Number(dato.creditos));
    if (!nombre || !AREAS[dato.area] || !Number.isFinite(creditos) ||
        creditos < CONFIG.electivaMinCreditos || creditos > CONFIG.electivaMaxCreditos) return null;
    const id = typeof dato.id === 'string' && dato.id ? dato.id : nuevoIdElectiva();
    return { id, nombre, creditos, area: dato.area };
}

function agregarElectiva(form) {
    const electiva = sanearElectiva({
        nombre: form.elements.nombre.value,
        creditos: form.elements.creditos.value,
        area: form.elements.area.value,
    });
    if (!electiva) {
        notificar(`Completá nombre, créditos (${CONFIG.electivaMinCreditos} a ${CONFIG.electivaMaxCreditos}) y área.`, { tipo: 'aviso' });
        return;
    }

    apilarDeshacer();
    app.electivas.push(electiva);
    refrescar();
    guardarProgreso();
    form.reset();
    form.elements.nombre.focus();
    notificar(`Se agregó «${electiva.nombre}» (${electiva.creditos} créditos).`);
}

function quitarElectiva(id) {
    const electiva = app.electivas.find(e => e.id === id);
    if (!electiva) return;

    apilarDeshacer();
    app.electivas = app.electivas.filter(e => e.id !== id);
    const desmarcadas = refrescar();
    guardarProgreso();
    if (desmarcadas.length) avisarDesmarcadas(desmarcadas);
    else notificar(`Se quitó «${electiva.nombre}».`, { accion: { label: 'Deshacer', fn: deshacer } });
}

/* ==========================================================================
   PERSISTENCIA
   ========================================================================== */

function datosActuales() {
    return {
        version: VERSION_DATOS,
        materias: app.materias,
        talleres: app.talleres,
        actividades: app.actividades,
        electivas: app.electivas,
    };
}

/* Deja todo sin marcar (antes de cargar datos, reiniciar o el ejemplo) */
function estadoVacio() {
    MATERIAS.forEach(m => app.materias[m.id] = 'sin-cursar');
    ACTIVIDADES.forEach(a => app.actividades[a.id] = false);
    app.talleres = 0;
    app.electivas = [];
}

function guardarProgreso() {
    try {
        localStorage.setItem(CLAVES.datos, JSON.stringify(datosActuales()));
    } catch (e) {
        console.warn('No se pudo guardar el progreso', e);
    }
}

/* Aplica datos guardados o importados sobre el estado actual.
   `migrado` indica datos de antes de la versión 3, cuando el contador de
   talleres también incluía la pasantía. */
function aplicarDatos(datos) {
    const resultado = { aplicadas: 0, electivas: 0, migrado: false };
    if (!datos || typeof datos !== 'object') return resultado;
    let aplicadas = 0;

    if (datos.materias && typeof datos.materias === 'object') {
        for (const [idOriginal, estado] of Object.entries(datos.materias)) {
            const id = IDS_MIGRADOS[idOriginal] || idOriginal;
            if (materiasPorId.has(id) && ESTADOS.includes(estado)) {
                app.materias[id] = estado;
                aplicadas++;
            }
        }
    }
    if (typeof datos.talleres === 'number') {
        app.talleres = Math.max(0, Math.min(CONFIG.maxCreditosTalleres, Math.round(datos.talleres))) || 0;
    }
    if (datos.actividades && typeof datos.actividades === 'object') {
        ACTIVIDADES.forEach(a => {
            if (typeof datos.actividades[a.id] === 'boolean') app.actividades[a.id] = datos.actividades[a.id];
        });
    }
    if (Array.isArray(datos.electivas)) {
        const vistos = new Set();
        datos.electivas.forEach(dato => {
            const electiva = sanearElectiva(dato);
            if (!electiva) return;
            if (vistos.has(electiva.id)) electiva.id = nuevoIdElectiva();
            vistos.add(electiva.id);
            app.electivas.push(electiva);
        });
    }

    resultado.aplicadas = aplicadas;
    resultado.electivas = app.electivas.length;
    resultado.migrado = (Number(datos.version) || 1) < VERSION_DATOS && app.talleres > 0;
    return resultado;
}

function avisarMigracion() {
    notificar(`Ahora talleres y pasantía se cargan por separado. Se conservaron tus ${app.talleres} créditos de talleres: ` +
        'si incluían la pasantía, marcala en su panel y restá 10 al contador.', { tipo: 'aviso', duracion: 12000 });
}

/* Devuelve true si los datos guardados eran de una versión anterior */
function cargarProgreso() {
    let migrado = false;
    try {
        const guardado = localStorage.getItem(CLAVES.datos);
        if (guardado) migrado = aplicarDatos(JSON.parse(guardado)).migrado;
    } catch (e) {
        console.warn('No se pudo leer el progreso guardado', e);
    }
    return migrado;
}

function guardarPreferencias() {
    try {
        localStorage.setItem(CLAVES.prefs, JSON.stringify({
            validarPrevias: app.validarPrevias,
            filtros: app.filtros,
        }));
    } catch (e) { /* almacenamiento no disponible */ }
}

function cargarPreferencias() {
    try {
        const prefs = JSON.parse(localStorage.getItem(CLAVES.prefs) || '{}');
        if (typeof prefs.validarPrevias === 'boolean') app.validarPrevias = prefs.validarPrevias;
        if (prefs.filtros) {
            app.filtros.estado = prefs.filtros.estado || 'todas';
            app.filtros.area = prefs.filtros.area || 'todas';
        }
    } catch (e) { /* preferencias corruptas: se usan las de fábrica */ }

    document.getElementById('switch-previas').checked = app.validarPrevias;
    document.getElementById('filtro-area').value = app.filtros.area;
    setFiltroEstado(app.filtros.estado);
}

/* ==========================================================================
   ACCIONES: ejemplo, reinicio, exportar, importar
   ========================================================================== */

function cargarDatosEjemplo() {
    if (!confirm('Esto reemplaza tu progreso actual por un ejemplo. ¿Seguir?')) return;

    apilarDeshacer();
    estadoVacio();
    EJEMPLO_EXONERADAS.forEach(id => { if (materiasPorId.has(id)) app.materias[id] = 'exonerada'; });
    EJEMPLO_ACTIVIDADES.forEach(id => { if (id in app.actividades) app.actividades[id] = true; });
    app.talleres = EJEMPLO_TALLERES;

    refrescar({ silencioso: true });
    guardarProgreso();
    notificar('Datos de ejemplo cargados.', { accion: { label: 'Deshacer', fn: deshacer } });
}

function reiniciarProgreso() {
    if (!confirm('Se van a borrar las materias marcadas, las electivas propias, los talleres, la pasantía y el proyecto. ¿Seguir?')) return;

    apilarDeshacer();
    estadoVacio();

    refrescar({ silencioso: true });
    guardarProgreso();
    notificar('Progreso reiniciado.', { accion: { label: 'Deshacer', fn: deshacer } });
}

function exportarProgreso() {
    const datos = { ...datosActuales(), exportado: new Date().toISOString() };
    const url = URL.createObjectURL(new Blob([JSON.stringify(datos, null, 2)], { type: 'application/json' }));
    const enlace = el('a', { href: url, download: `malla-progreso-${new Date().toISOString().slice(0, 10)}.json` });

    document.body.appendChild(enlace);
    enlace.click();
    enlace.remove();
    URL.revokeObjectURL(url);
    notificar('Progreso exportado.');
}

function importarProgreso(archivo) {
    const lector = new FileReader();
    lector.onload = () => {
        try {
            const datos = JSON.parse(lector.result);
            if (!datos || typeof datos !== 'object') throw new Error('formato');
            apilarDeshacer();
            estadoVacio();
            const { aplicadas, electivas, migrado } = aplicarDatos(datos);

            refrescar({ silencioso: true });
            guardarProgreso();
            const extra = electivas ? ` y ${electivas} electivas propias` : '';
            notificar(`Se importaron ${aplicadas} materias${extra}.`, { accion: { label: 'Deshacer', fn: deshacer } });
            if (migrado) avisarMigracion();
        } catch (e) {
            notificar('El archivo no tiene un formato válido.', { tipo: 'aviso' });
        }
    };
    lector.readAsText(archivo);
}

/* ==========================================================================
   NOTIFICACIONES
   ========================================================================== */

function notificar(mensaje, { tipo = 'info', duracion = 4500, accion = null } = {}) {
    const pila = document.getElementById('toasts');
    const toast = el('div', { class: `toast toast-${tipo}`, role: 'status' },
        el('span', { class: 'toast-msg', text: mensaje }));

    const cerrar = () => {
        toast.classList.add('saliendo');
        setTimeout(() => toast.remove(), 200);
    };

    if (accion) {
        const btn = el('button', { class: 'toast-accion', type: 'button', text: accion.label });
        btn.addEventListener('click', () => { accion.fn(); cerrar(); });
        toast.appendChild(btn);
    }

    const cerrarBtn = el('button', { class: 'toast-cerrar', type: 'button', 'aria-label': 'Cerrar aviso', text: '×' });
    cerrarBtn.addEventListener('click', cerrar);
    toast.appendChild(cerrarBtn);

    pila.appendChild(toast);
    setTimeout(cerrar, duracion);
}

/* ==========================================================================
   TEMA CLARO / OSCURO
   ========================================================================== */

function aplicarTema(tema) {
    document.documentElement.setAttribute('data-theme', tema);
    try { localStorage.setItem(CLAVES.tema, tema); } catch (e) { /* ignorar */ }
    const boton = document.getElementById('theme-toggle');
    if (boton) boton.setAttribute('aria-label', tema === 'dark' ? 'Cambiar a tema claro' : 'Cambiar a tema oscuro');
}

function inicializarTema() {
    let tema;
    try { tema = localStorage.getItem(CLAVES.tema); } catch (e) { tema = null; }
    if (!tema) tema = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    aplicarTema(tema);
}

/* ==========================================================================
   EVENTOS
   ========================================================================== */

function conectarEventos() {
    /* --- Tarjetas de materia (delegación) --- */
    document.addEventListener('click', evento => {
        const btn = evento.target.closest('.btn');
        if (!btn) return;
        alternarMateria(btn.dataset.id, evento.shiftKey);
        /* El tooltip visible queda desactualizado tras cambiar el estado */
        if (tooltip.objetivo === btn) mostrarTooltip(btn);
    });

    /* En pantallas táctiles no hay "pointerout": cerramos al tocar afuera */
    document.addEventListener('pointerdown', evento => {
        if (!evento.target.closest('.btn')) { ocultarTooltip(); limpiarResaltado(); }
    });

    document.addEventListener('pointerover', evento => {
        const btn = evento.target.closest('.btn');
        if (btn && btn !== tooltip.objetivo) {
            mostrarTooltip(btn);
            resaltarRelaciones(btn.dataset.id);
        }
    });

    document.addEventListener('pointerout', evento => {
        const btn = evento.target.closest('.btn');
        if (btn && !btn.contains(evento.relatedTarget)) {
            ocultarTooltip();
            limpiarResaltado();
        }
    });

    document.addEventListener('focusin', evento => {
        const btn = evento.target.closest('.btn');
        if (btn) { mostrarTooltip(btn); resaltarRelaciones(btn.dataset.id); }
    });

    document.addEventListener('focusout', evento => {
        if (evento.target.closest('.btn')) { ocultarTooltip(); limpiarResaltado(); }
    });

    window.addEventListener('scroll', () => { if (tooltip.objetivo) posicionarTooltip(tooltip.objetivo); }, { passive: true });
    window.addEventListener('resize', () => { if (tooltip.objetivo) posicionarTooltip(tooltip.objetivo); });

    /* --- Buscador y filtros --- */
    const buscador = document.getElementById('buscador');
    buscador.addEventListener('input', () => {
        app.filtros.texto = normalizar(buscador.value);
        document.getElementById('limpiar-busqueda').hidden = !buscador.value;
        aplicarFiltros();
    });

    document.getElementById('limpiar-busqueda').addEventListener('click', () => {
        buscador.value = '';
        app.filtros.texto = '';
        document.getElementById('limpiar-busqueda').hidden = true;
        aplicarFiltros();
        buscador.focus();
    });

    document.querySelectorAll('.chip[data-filtro]').forEach(chip => {
        chip.addEventListener('click', () => setFiltroEstado(chip.dataset.filtro));
    });

    document.getElementById('filtro-area').addEventListener('change', evento => {
        app.filtros.area = evento.target.value;
        aplicarFiltros();
        guardarPreferencias();
    });

    document.getElementById('switch-previas').addEventListener('change', evento => {
        app.validarPrevias = evento.target.checked;
        refrescar({ silencioso: true });
        guardarPreferencias();
        notificar(app.validarPrevias
            ? 'Validación de previas activada.'
            : 'Validación desactivada: podés marcar cualquier materia.');
    });

    /* --- Acciones --- */
    document.getElementById('accion-ejemplo').addEventListener('click', cargarDatosEjemplo);
    document.getElementById('accion-reiniciar').addEventListener('click', reiniciarProgreso);
    document.getElementById('accion-exportar').addEventListener('click', exportarProgreso);
    document.getElementById('accion-deshacer').addEventListener('click', deshacer);

    const inputArchivo = document.getElementById('import-file');
    document.getElementById('accion-importar').addEventListener('click', () => inputArchivo.click());
    inputArchivo.addEventListener('change', () => {
        if (inputArchivo.files[0]) importarProgreso(inputArchivo.files[0]);
        inputArchivo.value = '';
    });

    /* --- Talleres --- */
    document.getElementById('taller-menos').addEventListener('click', () => cambiarCreditosTaller(-1));
    document.getElementById('taller-mas').addEventListener('click', () => cambiarCreditosTaller(1));

    /* --- Pasantía y proyecto --- */
    document.getElementById('actividades').addEventListener('click', evento => {
        const boton = evento.target.closest('.actividad-toggle');
        if (boton) alternarActividad(boton.dataset.actividad);
    });

    /* --- Electivas propias --- */
    document.getElementById('form-electiva').addEventListener('submit', evento => {
        evento.preventDefault();
        agregarElectiva(evento.target);
    });
    document.getElementById('electivas-lista').addEventListener('click', evento => {
        const boton = evento.target.closest('.electiva-quitar');
        if (boton) quitarElectiva(boton.dataset.electiva);
    });

    /* --- Tema --- */
    document.getElementById('theme-toggle').addEventListener('click', () => {
        aplicarTema(document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark');
    });

    /* --- Atajos de teclado --- */
    document.addEventListener('keydown', evento => {
        const escribiendo = ['INPUT', 'SELECT', 'TEXTAREA'].includes(evento.target.tagName);

        /* Mientras se escribe, Ctrl+Z deshace el texto del campo, no el progreso */
        if ((evento.ctrlKey || evento.metaKey) && evento.key.toLowerCase() === 'z' && !escribiendo) {
            evento.preventDefault();
            deshacer();
        } else if (evento.key === '/' && !escribiendo) {
            evento.preventDefault();
            buscador.focus();
        } else if (evento.key === 'Escape') {
            ocultarTooltip();
            if (evento.target === buscador) {
                buscador.value = '';
                app.filtros.texto = '';
                document.getElementById('limpiar-busqueda').hidden = true;
                aplicarFiltros();
            }
        }
    });
}

/* ==========================================================================
   ARRANQUE
   ========================================================================== */

function iniciar() {
    /* Índices: materias por id, previas normalizadas y relación inversa */
    MATERIAS.forEach(materia => {
        materia.previas = materia.previas || {};
        materia.previas.aprobadas = materia.previas.aprobadas || [];
        materia.previas.exoneradas = materia.previas.exoneradas || [];
        materiasPorId.set(materia.id, materia);
    });
    estadoVacio();

    MATERIAS.forEach(materia => {
        [...materia.previas.aprobadas, ...materia.previas.exoneradas].forEach(dep => {
            if (!habilitaA.has(dep)) habilitaA.set(dep, []);
            habilitaA.get(dep).push(materia.id);
        });
    });

    tooltip.nodo = document.getElementById('tooltip');

    inicializarTema();
    renderConfig();
    renderMalla();
    renderOpcionales();
    renderActividades();
    renderFormElectivas();
    renderResumen();
    renderTitulos();
    renderFiltroAreas();
    conectarEventos();
    const migrado = cargarProgreso();
    cargarPreferencias();
    refrescar({ silencioso: true });

    /* Pasa los datos viejos al formato nuevo para avisar una sola vez */
    if (migrado) {
        guardarProgreso();
        avisarMigracion();
    }
}

document.addEventListener('DOMContentLoaded', iniciar);

/* API mínima para usar desde la consola */
window.malla = {
    estado: app,
    cargarDatosEjemplo,
    reiniciarProgreso,
    exportarProgreso,
    deshacer,
    alternarActividad,
};
