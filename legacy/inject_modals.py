import os

html_modals = """
        <!-- MODAL: VARIABLES NÓMINA -->
        <div id="modal-variables-nomina" style="display: none; position: fixed; top: 0; left: 0; width: 100vw; height: 100vh; background: rgba(0,0,0,0.85); z-index: 9999; justify-content: center; align-items: center;">
            <div style="background: var(--color-bg-dark); width: 500px; max-width: 90%; border-radius: 12px; border: 1px solid #333; overflow: hidden; display: flex; flex-direction: column;">
                <div style="padding: 20px; border-bottom: 1px solid #333; display: flex; justify-content: space-between; align-items: center;">
                    <h3 style="margin: 0; font-size: 18px; display: flex; align-items: center; gap: 10px;">
                        <i class="fas fa-edit" style="color: #02ba9c;"></i> Variables del Mes
                    </h3>
                    <button class="btn-secondary" style="background: transparent; border: none; font-size: 20px; color: #888;" onclick="document.getElementById('modal-variables-nomina').style.display='none'">✕</button>
                </div>
                <div style="padding: 20px; display: flex; flex-direction: column; gap: 15px; overflow-y: auto; max-height: 60vh;">
                    <input type="hidden" id="var-trabajador-id">
                    <input type="hidden" id="var-trabajador-rut">
                    <input type="hidden" id="var-cliente-rut">
                    <input type="hidden" id="var-periodo">
                    <div>
                        <label style="display: block; font-size: 12px; color: #888; margin-bottom: 5px;">Trabajador</label>
                        <input type="text" id="var-trabajador-nombre" readonly style="width: 100%; padding: 10px; border-radius: 8px; border: 1px solid #333; background: #111; color: #fff;">
                    </div>
                    <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 10px;">
                        <div>
                            <label style="display: block; font-size: 12px; color: #888; margin-bottom: 5px;">Días Trabajados / Ausencias</label>
                            <input type="number" id="var-dias" value="30" max="30" min="0" style="width: 100%; padding: 10px; border-radius: 8px; border: 1px solid #333; background: #222; color: #fff;">
                        </div>
                        <div>
                            <label style="display: block; font-size: 12px; color: #888; margin-bottom: 5px;">Horas Extras (Cantidad)</label>
                            <input type="number" id="var-he" value="0" min="0" style="width: 100%; padding: 10px; border-radius: 8px; border: 1px solid #333; background: #222; color: #fff;">
                        </div>
                    </div>
                    <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 10px;">
                        <div>
                            <label style="display: block; font-size: 12px; color: #888; margin-bottom: 5px;">Bonos del Mes ($)</label>
                            <input type="number" id="var-bonos" value="0" min="0" style="width: 100%; padding: 10px; border-radius: 8px; border: 1px solid #333; background: #222; color: #fff;">
                        </div>
                        <div>
                            <label style="display: block; font-size: 12px; color: #888; margin-bottom: 5px;">Anticipos Entregados ($)</label>
                            <input type="number" id="var-anticipos" value="0" min="0" style="width: 100%; padding: 10px; border-radius: 8px; border: 1px solid #333; background: #222; color: #fff;">
                        </div>
                    </div>
                    <div>
                        <label style="display: block; font-size: 12px; color: #888; margin-bottom: 5px;">Licencia Médica (Info)</label>
                        <select id="var-licencia" style="width: 100%; padding: 10px; border-radius: 8px; border: 1px solid #333; background: #222; color: #fff;">
                            <option value="NO">No</option>
                            <option value="SI">Sí</option>
                        </select>
                    </div>
                </div>
                <div style="padding: 20px; border-top: 1px solid #333; display: flex; justify-content: flex-end; gap: 10px; background: #1a1a1a;">
                    <button class="btn-secondary" style="background: transparent; border: 1px solid #555; padding: 10px 20px; border-radius: 8px; color: white;" onclick="document.getElementById('modal-variables-nomina').style.display='none'">Cancelar</button>
                    <button class="btn-primary" style="background: #02ba9c; padding: 10px 20px; border-radius: 8px; border: none; font-weight: 500; color: #000;" onclick="previewNomina()">Calcular (Preview)</button>
                </div>
            </div>
        </div>

        <!-- MODAL: PREVIEW NÓMINA -->
        <div id="modal-preview-nomina" style="display: none; position: fixed; top: 0; left: 0; width: 100vw; height: 100vh; background: rgba(0,0,0,0.85); z-index: 10000; justify-content: center; align-items: center;">
            <div style="background: var(--color-bg-dark); width: 600px; max-width: 90%; border-radius: 12px; border: 1px solid #333; overflow: hidden; display: flex; flex-direction: column;">
                <div style="padding: 20px; border-bottom: 1px solid #333; display: flex; justify-content: space-between; align-items: center;">
                    <h3 style="margin: 0; font-size: 18px; display: flex; align-items: center; gap: 10px;">
                        <i class="fas fa-file-invoice-dollar" style="color: #e91e63;"></i> Previsualización Liquidación
                    </h3>
                    <button class="btn-secondary" style="background: transparent; border: none; font-size: 20px; color: #888;" onclick="document.getElementById('modal-preview-nomina').style.display='none'">✕</button>
                </div>
                <div style="padding: 20px; display: flex; flex-direction: column; gap: 15px; overflow-y: auto; max-height: 60vh;" id="preview-nomina-content">
                    <!-- Contenido dinámico -->
                </div>
                <div style="padding: 20px; border-top: 1px solid #333; display: flex; justify-content: flex-end; gap: 10px; background: #1a1a1a;">
                    <button class="btn-secondary" style="background: transparent; border: 1px solid #555; padding: 10px 20px; border-radius: 8px; color: white;" onclick="document.getElementById('modal-preview-nomina').style.display='none'">Cancelar</button>
                    <button class="btn-primary" style="background: linear-gradient(135deg, #e91e63, #c2185b); padding: 10px 20px; border-radius: 8px; border: none; font-weight: 500; color: #fff;" onclick="generarYGuardarNomina()">Generar y Guardar PDF</button>
                </div>
            </div>
        </div>
"""

with open('admin.html', 'r', encoding='utf-8') as f:
    content = f.read()

# Instead of relying on a button that might be gone, just append right before </body>
if "modal-variables-nomina" not in content:
    content = content.replace("</body>", html_modals + "\n</body>")

with open('admin.html', 'w', encoding='utf-8') as f:
    f.write(content)

print("Modals injected into admin.html")
