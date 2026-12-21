
        // Auth Protection
        firebase.auth().onAuthStateChanged((user) => {
            if (!user) {
                window.location.href = 'login.html';
            } else {
                document.getElementById('app-loader').style.display = 'none';
                document.getElementById('app-content').style.display = 'flex';
            }
        });

        // Prevenir carga desde bfcache (botón atrás)
        window.addEventListener('pageshow', (event) => {
            if (event.persisted) {
                window.location.reload();
            }
        });

        // Logout
        async function logout() {
            try {
                await firebase.auth().signOut();
                window.location.replace('login.html');
            } catch (err) {
                console.error("Error al cerrar sesión", err);
            }
        }

        async function createClient() {
            const rutEmpresa = document.getElementById('add-client-rut').value;
            const razonSocial = document.getElementById('add-client-razon').value;
            const contacto = document.getElementById('add-client-contacto').value;
            const telefono = document.getElementById('add-client-telefono').value;
            const email = document.getElementById('add-client-email').value;
            const direccion = document.getElementById('add-client-direccion').value;

            if(!rutEmpresa || !email) return alert("RUT y Correo son obligatorios.");

            const btn = document.getElementById('btn-create-client');
            btn.disabled = true;
            btn.innerText = "Creando...";

            try {
                const res = await fetch('http://localhost:3000/api/admin/create-client', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ rutEmpresa, razonSocial, contacto, telefono, email, direccion })
                });
                const data = await res.json();
                
                if(data.success) {
                    alert(`✅ Cliente y cuenta Auth creados con éxito.\n\nContraseña temporal para el cliente:\n${data.tempPassword}\n\nPor favor, guarda esta contraseña y compártela con el cliente.`);
                    document.getElementById('modal-add-client').style.display = 'none';
                    if(typeof loadClientes === 'function') loadClientes();
                } else {
                    alert("Error: " + data.error);
                }
            } catch(e) {
                console.error(e);
                alert("Error de conexión al crear cliente");
            } finally {
                btn.disabled = false;
                btn.innerText = "Continuar →";
            }
        }

        function switchView(viewId) {
            document.querySelectorAll('.module-view').forEach(v => v.style.display = 'none');
            document.getElementById(viewId).style.display = 'block';
            
            // Actualizar estilo del sidebar
            document.querySelectorAll('.menu-item').forEach(m => m.classList.remove('active'));
            const activeMenu = document.querySelector(`.menu-item[data-view="${viewId}"]`);
            if(activeMenu) activeMenu.classList.add('active');

            if(viewId === 'view-gestion-central') {
                document.getElementById('topbar-title').innerText = "Gestión Central";
            } else if(viewId === 'view-directorio') {
                document.getElementById('topbar-title').innerText = "Directorio de Clientes";
                if(typeof loadClientes === 'function') loadClientes();
            } else if (viewId === 'view-client-detail') {
                document.getElementById('topbar-title').innerText = "Detalle del Cliente";
            } else if (viewId === 'view-remuneraciones') {
                document.getElementById('topbar-title').innerText = "Motor de Nómina";
                if(typeof loadAdminRemuneraciones === 'function') loadAdminRemuneraciones();
            } else if (viewId === 'view-mi-negocio') {
                document.getElementById('topbar-title').innerText = "Mi Negocio";
            } else if (viewId === 'view-calendario') {
                document.getElementById('topbar-title').innerText = "Calendario Tributario";
            } else if (viewId === 'view-documental') {
                document.getElementById('topbar-title').innerText = "Gestión Documental";
            } else if (viewId === 'view-bandeja') {
                document.getElementById('topbar-title').innerText = "Bandeja de Documentos";
            } else if (viewId === 'view-alertas') {
                document.getElementById('topbar-title').innerText = "Centro de Alertas";
            }
        }
    