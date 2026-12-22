/* ==========================================================================
   PLAN 97 — INGENIERÍA EN COMPUTACIÓN (FING, UdelaR)
   Fuente única de datos: para agregar o editar una materia alcanza con
   tocar este archivo. La interfaz se genera a partir de acá.

   Modelo de previas (así funciona el plan):
     previas.aprobadas  -> exige CURSO aprobado  (sirve "aprobada" o "exonerada")
     previas.exoneradas -> exige EXAMEN aprobado (sirve solo "exonerada")
   ========================================================================== */
'use strict';

const CONFIG = {
    creditosIngeniero: 450,
    creditosAnalista: 270,

    /* Tope del contador manual de TALLERES. No incluye la pasantía ni el
       proyecto de grado, que se cargan aparte (ver ACTIVIDADES). */
    maxCreditosTalleres: 18,

    /* Rango permitido para una electiva propia */
    electivaMinCreditos: 1,
    electivaMaxCreditos: 30,

    /* Mínimos por área para el título de Analista en Computación */
    requisitosAnalista: [
        { area: 'prog',    min: 60 },
        { area: 'arqsisr', min: 30 },
        { area: 'gestion', min: 10 },
        { area: 'bdatos',  min: 10 },
        { area: 'actint',  min: 15 },
    ],
};

/* Áreas de formación. `max` es solo el objetivo visual de las mini-barras
   (0 = área sin mínimo, se muestra solo el acumulado); no es un requisito
   del plan. Los mínimos reales están en CONFIG.requisitosAnalista y GRUPOS.
   Ojo: `actint.max` no tiene relación con CONFIG.maxCreditosTalleres, que
   solo limita el contador manual de talleres. */
const AREAS = {
    mate:     { nombre: 'Matemática',                corto: 'Mate',      max: 70, grupo: 'basicas' },
    ciencias: { nombre: 'Ciencias Experimentales',   corto: 'Ciencias',  max: 10, grupo: 'basicas' },
    prog:     { nombre: 'Programación',              corto: 'Prog',      max: 60, grupo: 'tecnicas' },
    arqsisr:  { nombre: 'Arquitectura, SO y Redes',  corto: 'Arq/SO',    max: 30, grupo: 'tecnicas' },
    bdatos:   { nombre: 'Bases de Datos',            corto: 'BD',        max: 10, grupo: 'tecnicas' },
    ingsoft:  { nombre: 'Ingeniería de Software',    corto: 'Ing. Soft', max: 10, grupo: 'tecnicas' },
    gestion:  { nombre: 'Gestión',                   corto: 'Gestión',   max: 10, grupo: 'tecnicas' },
    actint:   { nombre: 'Talleres y Proyectos',      corto: 'Talleres',  max: 45, grupo: 'tecnicas' },
    invstop:  { nombre: 'Investigación Operativa',   corto: 'Inv. Op.',  max: 10, grupo: 'tecnicas' },
    calcnum:  { nombre: 'Cálculo Numérico',          corto: 'Cálc. Num', max: 8,  grupo: 'tecnicas' },
    ia:       { nombre: 'Inteligencia Artificial',   corto: 'IA',        max: 0,  grupo: 'tecnicas' },
    sociales: { nombre: 'Sociales y Humanas',        corto: 'Sociales',  max: 10, grupo: 'complementarias' },
};

/* Los tres grupos de créditos que exige el plan */
const GRUPOS = {
    basicas:         { nombre: 'Básicas',                            min: 80 },
    tecnicas:        { nombre: 'Tecnológicas, Técnicas y Talleres',  min: 220,
                       nota: 'Incluye materias del área más los créditos electivos que sumes en ella.' },
    complementarias: { nombre: 'Complementarias',                    min: 10 },
};

/* --------------------------------------------------------------------------
   ACTIVIDADES (no son materias de la malla)
   Se marcan como realizadas o no y suman una cantidad FIJA de créditos.
   requisitos (se controlan solo con "Validar previas" activado):
     minCreditos -> créditos aprobados, sin contar la propia actividad
     minArea     -> mínimos por área, también sin contarla
   requeridaPara: título que no se obtiene sin esta actividad.
   Fuente: reglamentos de Pasantía y Proyecto de Grado (FING, Plan 97).
   -------------------------------------------------------------------------- */
const ACTIVIDADES = [
    { id: 'pasantia', nombre: 'Pasantía', creditos: 10, area: 'actint',
      descripcion: 'Práctica profesional reconocida por la comisión de pasantías. Suma exactamente 10 créditos.',
      requisitos: { minCreditos: 200 } },
    { id: 'proyectoGrado', nombre: 'Proyecto de Grado', creditos: 30, area: 'actint',
      descripcion: 'Proyecto final de la carrera. Es obligatorio para el título de Ingeniero.',
      requisitos: { minCreditos: 330, minArea: { mate: 70, prog: 60 } },
      requeridaPara: 'ingeniero' },
];

/* Agrupación visual de las materias opcionales */
const GRUPOS_OPCIONALES = [
    { id: 'g-bdatos',   nombre: 'Bases de Datos y Sistemas de Información', area: 'bdatos' },
    { id: 'g-ia',       nombre: 'Inteligencia Artificial',                  area: 'ia' },
    { id: 'g-ciencias', nombre: 'Ciencias Experimentales',                  area: 'ciencias' },
    { id: 'g-sociales', nombre: 'Sociales y Humanas',                       area: 'sociales' },
    { id: 'g-gestion',  nombre: 'Gestión',                                  area: 'gestion' },
    { id: 'g-talleres', nombre: 'Talleres',                                 area: 'actint' },
];

/* --------------------------------------------------------------------------
   MATERIAS
   semestre: número (obligatoria de la malla) | null (opcional / electiva)
   grupoOpt: id de GRUPOS_OPCIONALES cuando es opcional
   -------------------------------------------------------------------------- */
const MATERIAS = [

    /* ---------------------------- SEMESTRE 1 ---------------------------- */
    { id: 'calculoDiv',   nombre: 'Cálculo 1 (DIV)',        creditos: 13, area: 'mate', semestre: 1 },
    { id: 'gal1',         nombre: 'GAL 1',                  creditos: 9,  area: 'mate', semestre: 1 },
    { id: 'matDiscreta1', nombre: 'Matemática Discreta 1',  creditos: 9,  area: 'mate', semestre: 1 },

    /* ---------------------------- SEMESTRE 2 ---------------------------- */
    { id: 'calculoDivv',  nombre: 'Cálculo 2 (DIVV)',       creditos: 13, area: 'mate', semestre: 2,
      previas: { aprobadas: ['calculoDiv'] } },
    { id: 'gal2',         nombre: 'GAL 2',                  creditos: 9,  area: 'mate', semestre: 2,
      previas: { aprobadas: ['gal1'] } },
    { id: 'matDiscreta2', nombre: 'Matemática Discreta 2',  creditos: 9,  area: 'mate', semestre: 2,
      previas: { aprobadas: ['matDiscreta1', 'gal1'] } },
    { id: 'prog1',        nombre: 'Programación 1',         creditos: 10, area: 'prog', semestre: 2 },

    /* ---------------------------- SEMESTRE 3 ---------------------------- */
    { id: 'logica',       nombre: 'Lógica',                 creditos: 12, area: 'mate', semestre: 3,
      previas: { aprobadas: ['matDiscreta1'] } },
    { id: 'pye',          nombre: 'Probabilidad y Estadística', creditos: 10, area: 'mate', semestre: 3,
      previas: { aprobadas: ['calculoDivv'], exoneradas: ['calculoDiv', 'gal1'] } },
    { id: 'prog2',        nombre: 'Programación 2',         creditos: 12, area: 'prog', semestre: 3,
      previas: { aprobadas: ['prog1'] } },

    /* ---------------------------- SEMESTRE 4 ---------------------------- */
    { id: 'metNum',       nombre: 'Métodos Numéricos',      creditos: 8,  area: 'calcnum', semestre: 4,
      previas: { exoneradas: ['calculoDivv', 'calculoDiv', 'gal1', 'gal2', 'prog1'] } },
    { id: 'arquitectura', nombre: 'Arquitectura de Computadoras', creditos: 10, area: 'arqsisr', semestre: 4,
      previas: { aprobadas: ['prog2', 'logica', 'matDiscreta1'], exoneradas: ['calculoDiv', 'prog1'] } },
    { id: 'prog3',        nombre: 'Programación 3',         creditos: 15, area: 'prog', semestre: 4,
      previas: { aprobadas: ['prog2'], exoneradas: ['prog1', 'matDiscreta1'] } },

    /* ---------------------------- SEMESTRE 5 ---------------------------- */
    { id: 'sisop',        nombre: 'Sistemas Operativos',    creditos: 12, area: 'arqsisr', semestre: 5,
      previas: { aprobadas: ['arquitectura'], exoneradas: ['gal1', 'matDiscreta1', 'prog2', 'calculoDiv'] } },
    { id: 'iio',          nombre: 'Investigación Operativa', creditos: 10, area: 'invstop', semestre: 5,
      previas: { exoneradas: ['calculoDivv', 'gal2', 'gal1', 'calculoDiv', 'pye'] } },
    { id: 'teoleng',      nombre: 'Teoría de Lenguajes',    creditos: 12, area: 'prog', semestre: 5,
      previas: { aprobadas: ['prog3'], exoneradas: ['logica', 'matDiscreta1', 'gal1', 'calculoDiv'] } },
    { id: 'prog4',        nombre: 'Programación 4',         creditos: 15, area: 'prog', semestre: 5,
      previas: { exoneradas: ['prog1', 'prog2', 'matDiscreta1', 'calculoDiv'] } },

    /* ---------------------------- SEMESTRE 6 ---------------------------- */
    { id: 'redes',        nombre: 'Redes de Computadoras',  creditos: 12, area: 'arqsisr', semestre: 6,
      previas: { aprobadas: ['arquitectura', 'sisop'], exoneradas: ['prog3', 'calculoDiv'] } },
    { id: 'bd',           nombre: 'Base de Datos',          creditos: 15, area: 'bdatos', semestre: 6,
      previas: { exoneradas: ['prog3', 'matDiscreta2', 'logica'] } },
    { id: 'tallerProg',   nombre: 'Taller de Programación', creditos: 15, area: 'actint', semestre: 6,
      previas: { aprobadas: ['prog3'], exoneradas: ['prog4'] } },

    /* ---------------------------- SEMESTRE 7 ---------------------------- */
    { id: 'ingSoft',      nombre: 'Ingeniería de Software', creditos: 10, area: 'ingsoft', semestre: 7,
      previas: { aprobadas: ['bd', 'prog4', 'tallerProg'] } },
    { id: 'progLogica',   nombre: 'Programación Lógica',    creditos: 10, area: 'prog', semestre: 7,
      previas: { exoneradas: ['prog3', 'teoleng', 'logica', 'matDiscreta2'] } },
    { id: 'intProgFuncional', nombre: 'Programación Funcional', creditos: 10, area: 'prog', semestre: 7,
      previas: { exoneradas: ['prog2', 'matDiscreta1', 'logica', 'teoleng'] } },

    /* ---------------------------- SEMESTRE 8 ---------------------------- */
    { id: 'pis',          nombre: 'Proyecto de Ing. de Software (P.I.S)', creditos: 15, area: 'actint', semestre: 8,
      previas: { aprobadas: ['ingSoft'], exoneradas: ['prog4'] } },

    /* ======================= OPCIONALES / ELECTIVAS ====================== */

    /* --- Bases de datos y sistemas de información --- */
    { id: 'intDatos', nombre: 'Integración de Datos', creditos: 8, area: 'bdatos', semestre: null, grupoOpt: 'g-bdatos',
      previas: { exoneradas: ['bd'] } },
    { id: 'recInfo', nombre: 'Recuperación de Información Web', creditos: 9, area: 'bdatos', semestre: null, grupoOpt: 'g-bdatos',
      previas: { aprobadas: ['bd', 'prog3'] } },
    { id: 'bdNRel', nombre: 'BD No Relacionales', creditos: 10, area: 'bdatos', semestre: null, grupoOpt: 'g-bdatos',
      previas: { aprobadas: ['bd'] } },
    { id: 'ingOnto', nombre: 'Ingeniería de Ontologías', creditos: 6, area: 'bdatos', semestre: null, grupoOpt: 'g-bdatos',
      previas: { exoneradas: ['logica', 'bd'] } },
    /* Anexo B (plan 97): examen de Programación 4, examen de Fundamentos de Bases
       de Datos y curso aprobado de Taller de Programación. */
    { id: 'sig', nombre: 'Introducción a los SIG', creditos: 10, area: 'bdatos', semestre: null, grupoOpt: 'g-bdatos',
      previas: { aprobadas: ['tallerProg'], exoneradas: ['prog4', 'bd'] } },

    /* --- Inteligencia artificial --- */
    { id: 'intlnat', nombre: 'Proc. de Lenguaje Natural', creditos: 12, area: 'ia', semestre: null, grupoOpt: 'g-ia' },
    { id: 'modEst', nombre: 'Modelos Estadísticos', creditos: 6, area: 'ia', semestre: null, grupoOpt: 'g-ia',
      previas: { exoneradas: ['calculoDivv', 'gal2', 'pye'] } },

    /* --- Ciencias experimentales --- */
    { id: 'fisica', nombre: 'Física', creditos: 10, area: 'ciencias', semestre: null, grupoOpt: 'g-ciencias' },

    /* --- Sociales y humanas --- */
    { id: 'economia', nombre: 'Economía', creditos: 7, area: 'sociales', semestre: null, grupoOpt: 'g-sociales' },
    { id: 'cts', nombre: 'Ciencia, Tecnología y Sociedad', creditos: 8, area: 'sociales', semestre: null, grupoOpt: 'g-sociales' },
    { id: 'polCient', nombre: 'Políticas Científicas', creditos: 3, area: 'sociales', semestre: null, grupoOpt: 'g-sociales' },

    /* --- Gestión --- */
    { id: 'adminGI', nombre: 'Admin. General para Ingenieros', creditos: 5, area: 'gestion', semestre: null, grupoOpt: 'g-gestion' },
    { id: 'practicaAdminGI', nombre: 'Práctica de Administración', creditos: 5, area: 'gestion', semestre: null, grupoOpt: 'g-gestion',
      previas: { aprobadas: ['adminGI'] } },

    /* --- Talleres --- */
    { id: 'teti', nombre: 'TETI', creditos: 10, area: 'actint', semestre: null, grupoOpt: 'g-talleres' },
];

/* Materias que se marcan con el botón "Datos de ejemplo" */
const EJEMPLO_EXONERADAS = [
    'calculoDiv', 'gal1', 'matDiscreta1', 'calculoDivv', 'gal2', 'matDiscreta2',
    'prog1', 'logica', 'pye', 'prog2', 'prog3', 'prog4', 'tallerProg', 'economia',
    'teoleng', 'adminGI', 'progLogica', 'arquitectura', 'practicaAdminGI', 'intlnat',
    'bd', 'metNum', 'intProgFuncional', 'cts', 'polCient', 'iio', 'ingSoft', 'teti', 'sisop',
    'redes', 'pis', 'sig', 'ingOnto',
];
const EJEMPLO_TALLERES = 4;
const EJEMPLO_ACTIVIDADES = ['pasantia'];

/* Ids viejos que hay que traducir al cargar progreso guardado */
const IDS_MIGRADOS = { 'P.I.S': 'pis' };
