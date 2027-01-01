export function initModal() {
    const modals = [
        { modalId: 'modal-honorarios', openId: 'card-honorarios', closeId: 'close-honorarios-btn' },
        { modalId: 'modal-iva', openId: 'card-iva', closeId: 'close-iva-btn' },
        { modalId: 'modal-renta', openId: 'card-renta', closeId: 'close-renta-btn' },
        { modalId: 'modal-costo-trabajador', openId: 'card-costo-trabajador', closeId: 'close-costo-trabajador-btn' },
        { modalId: 'modal-diagnostico-regimen', openId: 'card-diagnostico-regimen', closeId: 'close-diagnostico-regimen-btn' },
        { modalId: 'modal-simulador-f29', openId: 'card-simulador-f29', closeId: 'close-simulador-f29-btn' }
    ];

    modals.forEach(({ modalId, openId, closeId }) => {
        const modal = document.getElementById(modalId);
        const openBtn = document.getElementById(openId);
        const closeBtn = document.getElementById(closeId);

        if (modal && openBtn && closeBtn) {
            openBtn.addEventListener('click', () => {
                modal.style.display = 'flex';
                const modalContent = modal.querySelector('.custom-modal-content');
                if (modalContent) {
                    modalContent.style.opacity = '0';
                    modalContent.style.transform = 'translateY(20px)';
                    setTimeout(() => {
                        modalContent.style.transition = 'all 0.3s ease';
                        modalContent.style.opacity = '1';
                        modalContent.style.transform = 'translateY(0)';
                    }, 10);
                }
            });

            closeBtn.addEventListener('click', () => {
                modal.style.display = 'none';
            });

            modal.addEventListener('click', (e) => {
                if (e.target === modal) {
                    modal.style.display = 'none';
                }
            });
        }
    });

    document.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape') return;
        modals.forEach(({ modalId }) => {
            const modal = document.getElementById(modalId);
            if (modal && modal.style.display === 'flex') {
                modal.style.display = 'none';
            }
        });
    });
}
