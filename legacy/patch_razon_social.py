import os

with open('js/admin.js', 'r', encoding='utf-8') as f:
    content = f.read()

content = content.replace(
    "const clienteNombreRaw = cliente.razonSocial || cliente.razon_social || cliente.nombre || cliente.NOMBRE_EMPRESA || cliente.nombre_empresa;",
    "const clienteNombreRaw = cliente.razonSocial || cliente.razon_social || cliente.RAZON_SOCIAL || cliente.nombre || cliente.NOMBRE_EMPRESA || cliente.nombre_empresa || cliente.EMPRESA || cliente.CLIENTE;"
)

content = content.replace(
    "const clienteNombre = clienteNombreRaw ? clienteNombreRaw : `Empresa Desconocida (RUT: ${clienteRut})`;",
    "const clienteNombre = clienteNombreRaw ? `${clienteNombreRaw} (RUT: ${clienteRut})` : `Empresa Desconocida (RUT: ${clienteRut})`;"
)

with open('js/admin.js', 'w', encoding='utf-8') as f:
    f.write(content)

print("admin.js patched for razon social")
