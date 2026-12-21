import os

def clean():
    with open('admin.html', 'r', encoding='utf-8') as f:
        content = f.read()
    
    idx = content.find('<div id="modal-variables-nomina"')
    if idx != -1:
        # Before the modal, there was a script tag closing or just a comment. 
        # Actually it's right before </body>. 
        # We can just cut the string at idx, then add </body></html>.
        # But wait, there might be other things before </body>?
        # The inject script just did: content.replace("</body>", html_modals + "\n</body>")
        # So everything after the injected modal is just </body></html>
        content = content[:idx] + '\n</body>\n</html>'
        with open('admin.html', 'w', encoding='utf-8') as f:
            f.write(content)
        print("Cleaned admin.html")
    else:
        print("Modal not found in admin.html")

clean()
