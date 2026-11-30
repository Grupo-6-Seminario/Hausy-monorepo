package main

import "testing"

// The text is Yacoub's microsite as the probe read it in November 2026.
func TestReadMicrosite(t *testing.T) {
	text := "Ingresar\nAnunciante Premier\nYacoub\nCamino General Belgrano y 493, Local 3\nPublica desde 2012\nNivel 4\nVer 834 calificaciones\n" +
		"¿Necesitás nuestro asesoramiento?\nMás filtros\n15.182 Yacoub - Propiedades e inmuebles en Argentina\nOrdenar\nUSD 60.000"
	var got Advertiser
	readMicrosite(&got, text)
	want := Advertiser{ActiveListings: 15182, PublishesSince: 2012, Plan: "Premier", Level: 4, Ratings: 834}
	if got != want {
		t.Fatalf("readMicrosite() = %+v, want %+v", got, want)
	}
}

// A microsite that states nothing leaves every field unknown.
func TestReadMicrositeWithoutARecord(t *testing.T) {
	var got Advertiser
	readMicrosite(&got, "Comprar\nAlquilar\nInmobiliaria Nueva\n3 Inmobiliaria Nueva - Propiedades e inmuebles en Argentina")
	if got != (Advertiser{ActiveListings: 3}) {
		t.Fatalf("readMicrosite() = %+v", got)
	}
}

// A microsite ZonaProp does not serve is a fact about the advertiser, not a
// failed read.
func TestReadMicrositeThatDoesNotExist(t *testing.T) {
	var got Advertiser
	readMicrosite(&got, "No encontramos la página que estás buscando\nIr a la página principal")
	if got != (Advertiser{NoProfile: true}) {
		t.Fatalf("readMicrosite() = %+v", got)
	}
}
