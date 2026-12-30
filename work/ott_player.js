window.onload = function () {
    const playerModal = document.getElementById('player-modal')
    const playerModalButton = document.getElementById('player-modal-btn')

    playerModalButton.addEventListener('change', (event) => {
      if (!event.currentTarget.checked) {
        playerModal.innerHTML = ''
      }
    })
};
