<script lang="ts">
  import banner from '../assets/sslk-banner.png';
</script>

<!-- Klubbens logga överst på varje utskrift. Syns bara vid utskrift. -->
<img class="print-logo" src={banner} alt="Sundsvalls Slalomklubb" />

<style>
  .print-logo { display: none; }
  @media print {
    .print-logo { display: block; width: 100%; height: auto; max-height: 2.4cm; object-fit: contain; object-position: left center; margin-bottom: 8px; }
  }
</style>
