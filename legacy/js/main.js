import { initModal } from './modules/modal.js';
import { initHonorariosGrid } from './modules/honorarios.js';
import { initIndicadores } from './modules/indicadores.js';
import { initIVACalculator } from './modules/iva.js';
import { initRentaSimulator } from './modules/renta.js';
import { initHerramientasPyme } from './modules/herramientasPyme.js';
import { initChatbot } from './modules/chatbot.js';

document.addEventListener('DOMContentLoaded', () => {
    // 1. Inicializar apertura y cierre de Modales
    initModal();

    // 2. Inicializar Grid Editable para Honorarios

    initHonorariosGrid();

    // 4. Inicializar Indicadores Económicos (API Mindicador)
    initIndicadores();

    // 5. Inicializar Calculadora de IVA
    initIVACalculator();

    // 6. Inicializar Simulador de Operación Renta
    initRentaSimulator();

    // 6b. Inicializar Calculadoras B2B Pyme (Costo Empleador, Diagnóstico Régimen, Simulador F29)
    initHerramientasPyme();

    // 7. Inicializar Asistente IA
    initChatbot();

    // 8. Comportamiento del Menú Móvil (Auto-cerrar al hacer clic)
    const navLinks = document.querySelectorAll('.navbar-nav .nav-link, .navbar-nav .btn-custom-primary');
    const navbarCollapse = document.getElementById('navbarNav');
    if (navbarCollapse) {
        navLinks.forEach(link => {
            link.addEventListener('click', () => {
                if (navbarCollapse.classList.contains('show')) {
                    // Usar la API de Bootstrap para ocultar el menú
                    const bsCollapse = bootstrap.Collapse.getOrCreateInstance(navbarCollapse);
                    if (bsCollapse) {
                        bsCollapse.hide();
                    }
                }
            });
        });
    }
});
