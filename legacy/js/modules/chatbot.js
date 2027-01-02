export function initChatbot(options = {}) {
    const isClientMode = Boolean(options && options.mode === 'client');
    const triggerBtn = document.getElementById('copilot-trigger-btn');
    const closeBtn = document.getElementById('copilot-close-btn');
    const container = document.getElementById('sv-copilot-container');
    const messagesArea = document.getElementById('copilot-messages');
    const quickOptions = document.getElementById('copilot-quick-options');
    const inputField = document.getElementById('copilot-input');
    const sendBtn = document.getElementById('copilot-send-btn');
    if (!triggerBtn || !closeBtn || !container || !messagesArea || !quickOptions || !inputField || !sendBtn) return;

    let isOpen = false;
    let hasBeenOpened = false;

    // --- Estado del Onboarding --- //
    let onboardingProfile = {
        giro: '',
        estructura: '',
        trabajadores: '',
        remuneraciones_alerta: false,
        deuda_previsional_alerta: false,
        bancos: [],
        cuentas_mixtas_alerta: false,
        sii_alerta: false
    };

    // Abrir / Cerrar
    triggerBtn.addEventListener('click', () => {
        isOpen = !isOpen;
        if (isOpen) {
            container.classList.remove('copilot-hidden');
            triggerBtn.style.transform = 'scale(0)';
            if (!hasBeenOpened) {
                setTimeout(sendWelcomeMessage, 300);
                hasBeenOpened = true;
            }
        }
    });

    closeBtn.addEventListener('click', () => {
        isOpen = false;
        container.classList.add('copilot-hidden');
        triggerBtn.style.transform = 'scale(1)';
    });

    function addMessage(text, isBot = true) {
        const msgDiv = document.createElement('div');
        msgDiv.classList.add('copilot-msg');
        msgDiv.classList.add(isBot ? 'copilot-msg-bot' : 'copilot-msg-user');
        msgDiv.innerHTML = text;
        messagesArea.appendChild(msgDiv);
        messagesArea.scrollTop = messagesArea.scrollHeight;
    }

    function showTyping() {
        const id = 'typing-' + Date.now();
        const msgDiv = document.createElement('div');
        msgDiv.id = id;
        msgDiv.classList.add('copilot-msg', 'copilot-msg-bot');
        msgDiv.innerHTML = '<span style="color:#aaa;">Escribiendo...</span>';
        messagesArea.appendChild(msgDiv);
        messagesArea.scrollTop = messagesArea.scrollHeight;
        return id;
    }

    function removeTyping(id) {
        const el = document.getElementById(id);
        if (el) el.remove();
    }

    function setQuickOptions(options) {
        quickOptions.innerHTML = '';
        options.forEach(opt => {
            const btn = document.createElement('button');
            btn.classList.add('copilot-chip');
            if (opt.selected) btn.classList.add('selected'); // Para selección múltiple
            btn.innerText = opt.label;
            btn.addEventListener('click', () => {
                if (opt.keepOptions) {
                    // Acción para selección múltiple
                    opt.action(btn);
                } else {
                    addMessage(opt.label, false);
                    quickOptions.innerHTML = '';
                    const typingId = showTyping();
                    setTimeout(() => {
                        removeTyping(typingId);
                        opt.action();
                    }, 800);
                }
            });
            quickOptions.appendChild(btn);
        });
    }

    // --- Lógica de envío al servidor Gemini (Público o Portal Cliente) --- //
    async function handleSend(overrideText = null) {
        const text = typeof overrideText === 'string' ? overrideText.trim() : inputField.value.trim();
        if (!text) return;

        if (typeof overrideText !== 'string') {
            inputField.value = '';
            addMessage(text, false);
        }
        quickOptions.innerHTML = '';
        const typingId = showTyping();

        // Check if we are waiting for a text input in Onboarding (Otro Giro)
        if (!isClientMode && window.onboardingWaitingForText === 'giro') {
            onboardingProfile.giro = text;
            window.onboardingWaitingForText = null;
            setTimeout(() => {
                removeTyping(typingId);
                startStep2();
            }, 800);
            return;
        }

        try {
            const endpoint = isClientMode ? '/api/cliente/chat' : '/api/chat';
            const response = await fetch(endpoint, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ message: text })
            });
            const data = await response.json();
            
            removeTyping(typingId);

            if (data.reply) {
                let formattedReply = String(data.reply)
                    .replace(/&/g, '&amp;')
                    .replace(/</g, '&lt;')
                    .replace(/>/g, '&gt;')
                    .replace(/\*\*(.*?)\*\*/g, '<b>$1</b>')
                    .replace(/\n/g, '<br>');
                addMessage(formattedReply, true);
            } else if (data.error) {
                addMessage(`❌ Error: ${data.error}`, true);
            }
        } catch (error) {
            removeTyping(typingId);
            addMessage("❌ No me pude conectar con el servidor.", true);
        }
    }

    sendBtn.addEventListener('click', () => handleSend());
    inputField.addEventListener('keypress', (e) => {
        if (e.key === 'Enter') handleSend();
    });

    // --- Menú Principal --- //
    function sendWelcomeMessage() {
        if (isClientMode) {
            addMessage("¡Hola! 👋 Soy <b>SV Assistant</b>, del equipo de SV Contabilidades.");
            setTimeout(() => {
                addMessage("Puedo revisar los registros actuales de tu portal (documentos, DTE, F29, liquidaciones y solicitudes). ¿Qué deseas consultar?");
                setQuickOptions([
                    { label: 'Explícame mis números del mes en simple', action: () => handleSend('Explícame en lenguaje simple y sin tecnicismos mis números actuales del portal (ventas, compras, F29, banco y liquidaciones)') },
                    { label: '¿Qué registros tengo en mi portal?', action: () => handleSend('¿Qué registros tengo actualmente en mi portal?') },
                    { label: '¿Tengo solicitudes pendientes?', action: () => handleSend('¿Tengo solicitudes abiertas o pendientes?') },
                    { label: 'Resumen de mis impuestos y banco', action: () => handleSend('Dame un resumen de mi F29, DTE y movimientos bancarios') }
                ]);
            }, 700);
            return;
        }
        addMessage("¡Hola! 👋 Soy <b>SV Assistant</b>, el asistente inteligente de SV Contabilidades.");
        setTimeout(() => {
            addMessage("Estoy aquí para ayudarte. ¿Qué necesitas hoy?");
            setQuickOptions([
                { label: 'Soy cliente nuevo (Onboarding)', action: startOnboarding },
                { label: 'Quiero cotizar un Plan', action: flowCotizar },
                { label: 'Dudas sobre impuestos', action: flowImpuestos }
            ]);
        }, 1000);
    }

    // ==========================================
    // FLUJO DE ONBOARDING CONVERSACIONAL
    // ==========================================

    function startOnboarding() {
        // Reset state
        onboardingProfile = {
            giro: '', estructura: '', trabajadores: '',
            remuneraciones_alerta: false, deuda_previsional_alerta: false,
            bancos: [], cuentas_mixtas_alerta: false, sii_alerta: false
        };

        addMessage("¡Hola! Soy el asistente de SV Contabilidades.");
        setTimeout(() => {
            addMessage("Vamos a conocer tu negocio para personalizar completamente tu servicio. Son solo 5 preguntas simples — toma menos de 5 minutos.");
            setTimeout(() => {
                startStep1();
            }, 1500);
        }, 1000);
    }

    // --- PASO 1 ---
    function startStep1() {
        addMessage("<b>Paso 1:</b> ¿A qué se dedica tu negocio? (Elige la opción que más se acerca)");
        setQuickOptions([
            { label: 'Servicios / Honorarios', action: () => { onboardingProfile.giro = 'Servicios / Honorarios'; processStep1(); } },
            { label: 'Comercio / Tienda', action: () => { onboardingProfile.giro = 'Comercio / Tienda'; processStep1(); } },
            { label: 'Gastronomía / Restaurante', action: () => { onboardingProfile.giro = 'Gastronomía / Restaurante'; processStep1(); } },
            { label: 'Construcción / Remodelación', action: () => { onboardingProfile.giro = 'Construcción / Remodelación'; processStep1(); } },
            { label: 'Salud / Bienestar', action: () => { onboardingProfile.giro = 'Salud / Bienestar'; processStep1(); } },
            { label: 'Tecnología / Digital', action: () => { onboardingProfile.giro = 'Tecnología / Digital'; processStep1(); } },
            { label: 'Otro (Escribir)', action: () => {
                addMessage("Por favor, escribe brevemente a qué te dedicas en el cuadro de texto de abajo y presiona enviar.");
                window.onboardingWaitingForText = 'giro';
            }}
        ]);
    }

    function processStep1() {
        const g = onboardingProfile.giro;
        if (g === 'Servicios / Honorarios') {
            addMessage("Entendido, eres prestador de servicios. Esto simplifica bastante tu sistema.");
        } else if (g === 'Comercio / Tienda' || g === 'Gastronomía / Restaurante') {
            addMessage("Perfecto, un negocio con ventas directas. Vamos a asegurarnos de llevar bien el IVA.");
        } else if (g === 'Construcción / Remodelación') {
            addMessage("Muy bien. La construcción tiene particularidades tributarias que vamos a considerar.");
        } else {
            addMessage("Excelente rubro. Lo registraré en tu perfil.");
        }
        setTimeout(startStep2, 1500);
    }

    // --- PASO 2 ---
    function startStep2() {
        addMessage("<b>Paso 2:</b> ¿Cómo está constituido tu negocio? (Esto nos ayuda a saber qué obligaciones tributarias tienes)");
        setQuickOptions([
            { label: 'Persona natural (boletas honorarios)', action: () => { onboardingProfile.estructura = 'Persona natural'; startStep3(); } },
            { label: 'Empresa (SpA, EIRL, Ltda)', action: () => { onboardingProfile.estructura = 'Empresa'; startStep3(); } },
            { label: 'Aún no he iniciado actividades', action: () => { onboardingProfile.estructura = 'Pendiente SII'; onboardingProfile.sii_alerta = true; handleNoSII(); } }
        ]);
    }

    function handleNoSII() {
        addMessage("<b>⚠️ Alerta: Inicio de actividades pendiente</b><br>Antes de continuar, necesitas iniciar actividades en el SII. Es un trámite gratuito que se hace en sii.cl. Sin esto, no puedes emitir boletas ni facturas.");
        setTimeout(() => {
            setQuickOptions([
                { label: 'Sí, explícame cómo hacerlo', action: () => {
                    addMessage("Para hacerlo necesitas ir a sii.cl > Servicios Online > RUT e Inicio de actividades. Te enviaremos una guía detallada a tu correo al finalizar.");
                    setTimeout(startStep3, 3000);
                }},
                { label: 'Lo haré después', action: () => {
                    startStep3();
                }}
            ]);
        }, 1000);
    }

    // --- PASO 3 ---
    function startStep3() {
        addMessage("<b>Paso 3:</b> ¿Tienes trabajadores con contrato de trabajo? (No cuentes los prestadores de servicios externos)");
        setQuickOptions([
            { label: 'No, trabajo solo', action: () => { onboardingProfile.trabajadores = 'No'; startStep4(); } },
            { label: 'Sí, 1 a 3 trabajadores', action: () => { onboardingProfile.trabajadores = '1 a 3'; askStep3B(); } },
            { label: 'Sí, más de 3 trabajadores', action: () => { onboardingProfile.trabajadores = 'Más de 3'; askStep3B(); } }
        ]);
    }

    function askStep3B() {
        addMessage("¿Pagas cotizaciones previsionales actualmente?");
        setQuickOptions([
            { label: 'Sí, al día con Previred', action: () => { askStep3C(); } },
            { label: 'A veces me atraso', action: () => { onboardingProfile.deuda_previsional_alerta = true; askStep3C(); } },
            { label: 'No las he pagado', action: () => { onboardingProfile.deuda_previsional_alerta = true; askStep3C(); } }
        ]);
    }

    function askStep3C() {
        addMessage("¿Sabes cuánto gana cada trabajador?");
        setQuickOptions([
            { label: 'Sí, tengo los contratos', action: () => { startStep4(); } },
            { label: 'Sí, pero no tengo los papeles', action: () => { startStep4(); } },
            { label: 'No estoy seguro', action: () => { onboardingProfile.remuneraciones_alerta = true; startStep4(); } }
        ]);
    }

    // --- PASO 4 ---
    function startStep4() {
        addMessage("<b>Paso 4:</b> ¿Con qué bancos o billeteras digitales operas? (Selecciona <b>todos</b> los que usas para tu negocio y luego haz clic en Continuar)");
        
        let bancosSeleccionados = new Set();
        const listaBancos = ['Banco Estado', 'Santander', 'BCI', 'Scotiabank', 'Itaú', 'BICE', 'MACH', 'Mercado Pago', 'Tenpo'];
        
        let optBancos = listaBancos.map(b => ({
            label: b,
            keepOptions: true,
            action: (btnElement) => {
                if (bancosSeleccionados.has(b)) {
                    bancosSeleccionados.delete(b);
                    btnElement.style.backgroundColor = "";
                    btnElement.style.color = "";
                } else {
                    bancosSeleccionados.add(b);
                    btnElement.style.backgroundColor = "var(--color-primary)";
                    btnElement.style.color = "white";
                }
            }
        }));

        optBancos.push({
            label: '✅ CONTINUAR',
            action: () => {
                if (bancosSeleccionados.size === 0) {
                    addMessage("Por favor selecciona al menos un banco o escribe que no usas bancos.", true);
                    startStep4(); // reiniciar options
                } else {
                    onboardingProfile.bancos = Array.from(bancosSeleccionados);
                    addMessage(onboardingProfile.bancos.join(", "), false);
                    quickOptions.innerHTML = '';
                    const typingId = showTyping();
                    setTimeout(() => {
                        removeTyping(typingId);
                        askStep4B();
                    }, 800);
                }
            }
        });

        setQuickOptions(optBancos);
    }

    function askStep4B() {
        addMessage("¿Tienes cuentas separadas para el negocio y lo personal?");
        setQuickOptions([
            { label: 'Sí, cuentas separadas', action: () => { finishOnboarding(); } },
            { label: 'No, uso la misma cuenta', action: () => { onboardingProfile.cuentas_mixtas_alerta = true; finishOnboarding(); } },
            { label: 'Tengo cuenta empresarial', action: () => { finishOnboarding(); } }
        ]);
    }

    // --- PASO 5: RESUMEN Y DOCUMENTOS ---
    function finishOnboarding() {
        addMessage("Perfecto, ya tengo todo lo que necesito para configurar tu servicio. Según lo que me contaste, estos son los documentos que necesito para comenzar:");
        
        let docs = [];
        docs.push({ doc: "Cartola bancaria", desc: "Últimos 3 meses", req: true });
        
        if (onboardingProfile.estructura === 'Empresa' || (onboardingProfile.estructura === 'Persona natural' && !onboardingProfile.sii_alerta)) {
            docs.push({ doc: "RUT / Inicio de actividades", desc: "Documento del SII", req: true });
        }
        
        if (onboardingProfile.trabajadores !== 'No' && onboardingProfile.trabajadores !== '') {
            docs.push({ doc: "Contratos de trabajo", desc: "Uno por cada trabajador", req: true });
            docs.push({ doc: "Liquidaciones de sueldo", desc: "Del mes anterior", req: false });
        }

        if (onboardingProfile.estructura === 'Persona natural') {
            docs.push({ doc: "Historial de boletas", desc: "Descarga desde sii.cl", req: true });
        }

        if (onboardingProfile.estructura === 'Empresa') {
            docs.push({ doc: "Últimas declaraciones F29", desc: "De los últimos 3 meses", req: false });
            if (onboardingProfile.giro !== 'Servicios / Honorarios') {
                docs.push({ doc: "Facturas", desc: "Compra y venta", req: false });
            }
        }

        // Generar tabla HTML
        let tableHTML = `<table style="width:100%; font-size:12px; border-collapse: collapse; margin-top:10px;">
            <tr style="background:rgba(255,255,255,0.1); border-bottom:1px solid rgba(255,255,255,0.2);">
                <th style="padding:5px; text-align:left;">Documento</th>
                <th style="padding:5px; text-align:center;">Obligatorio</th>
            </tr>`;
        
        docs.forEach(d => {
            tableHTML += `<tr style="border-bottom:1px solid rgba(255,255,255,0.05);">
                <td style="padding:5px;"><b>${d.doc}</b><br><span style="color:#aaa; font-size:10px;">${d.desc}</span></td>
                <td style="padding:5px; text-align:center;">${d.req ? '🔴 Sí' : '⚪ Opcional'}</td>
            </tr>`;
        });
        tableHTML += `</table>`;

        setTimeout(() => {
            addMessage(tableHTML);
            
            setTimeout(() => {
                addMessage("Cuando hayas subido los documentos (puedes enviarlos por correo o subirlos al portal), el sistema comenzará a procesar tu información. En menos de 24 horas recibirás el primer resumen de la salud financiera de tu negocio.");
                
                // Enviar datos al "backend"
                console.log("Onboarding Completo Payload:", onboardingProfile);
                
                setTimeout(() => {
                    setQuickOptions([
                        { label: 'Entendido, terminar', action: resetFlow }
                    ]);
                }, 1000);

            }, 1000);
        }, 1000);
    }

    // --- Otros flujos ---
    function flowCotizar() {
        addMessage("¡Excelente elección! Nuestros planes incluyen conciliación segura y tecnología de punta.");
        setTimeout(() => {
            addMessage("Para enviarte una propuesta exacta, ¿Podrías indicarme a qué correo te contactamos?");
            setQuickOptions([
                { label: 'Ir al WhatsApp 📱', action: () => window.open('https://wa.me/56900000000', '_blank') },
                { label: 'Ver Servicios', action: () => {
                    closeBtn.click();
                    const tab = new bootstrap.Tab(document.querySelector('#servicios-tab'));
                    tab.show();
                }}
            ]);
        }, 1000);
    }

    function flowImpuestos() {
        addMessage("La normativa tributaria en Chile cambia constantemente. Aquí te dejo algunos temas clave:");
        setTimeout(() => {
            setQuickOptions([
                { label: '¿Qué es el F29?', action: () => {
                    addMessage("El Formulario 29 es la declaración mensual de impuestos en Chile (IVA, Retenciones, PPM). Vence generalmente los 20 de cada mes si declaras por internet.");
                    resetFlow();
                }},
                { label: 'Operación Renta', action: () => {
                    addMessage("La Operación Renta (F22) se realiza en abril de cada año. Te recomiendo usar nuestro Simulador Gratuito en la pestaña Herramientas.");
                    resetFlow();
                }}
            ]);
        }, 500);
    }

    function resetFlow() {
        setTimeout(() => {
            setQuickOptions([
                { label: 'Ir al Menú Principal', action: sendWelcomeMessage }
            ]);
        }, 1500);
    }
}
