ESKUAL UDAlERRIAK — lehen bertsioaren oinarria

Fitxategiak:
- index.html: interfazea
- style.css: itxura
- app.js: jokoaren logika
- municipalites.json: 682 udalerrien datuak
- Euskal_Herria_municipalities.svg: udalerrien mapa

Proba lokala:
1. Ireki terminal bat karpeta honetan.
2. Exekutatu: python -m http.server 8000
3. Nabigatzailean ireki: http://localhost:8000

OHARRA:
Mapa honen SVG identifikatzaileak automatikoki parekatuta, gaur-gaurkoz 227 udalerri baino ez dira lotzen modu fidagarrian datu-baseko izenekin edo onartutako aldaerekin. Idatzizko moduak 682 udalerriak erabiltzen ditu; kokapen eta forma moduak une honetan lotutako udalerriak bakarrik erakusten ditu. Gainerako poligonoen lotura osatu behar da, hiru moduak 682 udalerriekin erabilgarri izan daitezen.

Datuen aurrerapena nabigatzaileko localStorage-n gordetzen da.
